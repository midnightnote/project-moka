// Loopback-only control endpoint used by the stdio MCP shim (NOT itself the MCP surface).
// Defences: bind 127.0.0.1 on an ephemeral port; per-launch random bearer token (timing-safe compare);
// Host must equal 127.0.0.1:<port> (DNS rebinding); any Origin header or Sec-Fetch-Site != none => reject
// (browsers can never call it; the shim is a non-browser client); POST + JSON only; body capped; in-flight capped;
// fixed tool allowlist; errors never echo input. Request bodies are never logged.
import http from 'node:http';
import crypto from 'node:crypto';
import { LIMITS } from './limits.js';
import { MokaError } from './moka-core.js';

export const TOOL_NAMES = Object.freeze(['moka_status', 'moka_character_get', 'moka_speak', 'moka_set_emotion', 'moka_stop']);

function tokenOk(header, token) {
  const m = /^Bearer (.+)$/.exec(header ?? '');
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1]).digest();
  const b = crypto.createHash('sha256').update(token).digest();
  return crypto.timingSafeEqual(a, b);
}

// Fixed internal operation (NOT a tool): the stdio shim reports that its own MCP connection ended.
// It only releases that clientId's registration (an accepted bubble keeps its original hold,); it takes no tool name, path, URL or command.
export const DISCONNECT_PATH = '/v1/disconnect';

// `admission` = core.admit() snapshot taken before the body was read; only body-changing tools check it.
export function dispatchTool(core, tool, args, clientId, admission) {
  switch (tool) {
    case 'moka_status': return core.status();
    case 'moka_character_get': return core.characterGet();
    case 'moka_speak': return core.speak({ ...args, clientId, admission });
    case 'moka_set_emotion': return core.setEmotion({ ...args, clientId, admission });
    case 'moka_stop': return core.stop({ clientId });
    default: throw new MokaError('unknown_tool', 'unknown tool');
  }
}

export function startControlServer({ core, token = crypto.randomBytes(32).toString('hex') } = {}) {
  let inFlight = 0;
  let expectedHost = null;
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    if (req.headers.host !== expectedHost) return send(res, 403, { error: 'forbidden' });
    if (req.headers.origin !== undefined) return send(res, 403, { error: 'forbidden' });
    const sfs = req.headers['sec-fetch-site'];
    if (sfs !== undefined && sfs !== 'none') return send(res, 403, { error: 'forbidden' });
    if (!tokenOk(req.headers.authorization, token)) return send(res, 401, { error: 'unauthorized' });
    if (req.method !== 'POST' || (req.url !== '/v1/call' && req.url !== DISCONNECT_PATH)) return send(res, 404, { error: 'not_found' });
    if (!/^application\/json(;|$)/i.test(req.headers['content-type'] ?? '')) return send(res, 415, { error: 'unsupported_media_type' });
    if (inFlight >= LIMITS.maxInFlight) return send(res, 429, { error: 'too_many_requests' });
    inFlight += 1;
    // Release the slot exactly once whichever of end / error / close (client abort) comes first.
    let released = false;
    const release = () => { if (!released) { released = true; inFlight -= 1; } };
    const admission = core.admit?.();
    const isDisconnect = req.url === DISCONNECT_PATH;
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > LIMITS.maxBodyBytes) { over = true; chunks.length = 0; return; }
      if (!over) chunks.push(c);
    });
    req.on('end', () => {
      release();
      if (over) return send(res, 413, { error: 'payload_too_large' });
      let msg;
      try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { error: 'invalid_json' }); }
      if (isDisconnect) {
        if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.clientId !== 'string' || !LIMITS.clientIdPattern.test(msg.clientId)) {
          return send(res, 400, { error: 'invalid_request' });
        }
        core.disconnect(msg.clientId);
        return send(res, 200, { ok: true });
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.tool !== 'string' || !TOOL_NAMES.includes(msg.tool)
        || (msg.args !== undefined && (typeof msg.args !== 'object' || msg.args === null || Array.isArray(msg.args)))) {
        return send(res, 400, { error: 'invalid_request' });
      }
      try {
        const result = dispatchTool(core, msg.tool, msg.args ?? {}, msg.clientId, admission);
        send(res, 200, { ok: true, result });
      } catch (e) {
        if (e instanceof MokaError) return send(res, 200, { ok: false, error: { code: e.code, message: e.message, ...e.extra } });
        return send(res, 500, { error: 'internal' });
      }
    });
    req.on('error', release);
    req.on('close', release);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      expectedHost = `127.0.0.1:${port}`;
      resolve({
        port, token, inFlight: () => inFlight,
        close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }),
      });
    });
  });
}

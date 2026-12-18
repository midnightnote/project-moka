#!/usr/bin/env node
// Moka Desktop MCP server over STDIO (real MCP protocol via the official SDK). ChatGPT Desktop "Work locally" /
// other local MCP clients spawn this as an ordinary user process. It finds the running app through the per-user
// endpoint file (no token/port typed by the user) and forwards the 5 tool calls over loopback. It has no fs/shell/
// network tools. If the app is not running, tools return a clear error; nothing is started or elevated.
import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { TOOLS } from './tools.js';
import { defaultEndpointPath, readEndpoint } from '../src/endpoint-file.js';

const drain = async (res) => { try { await res.arrayBuffer(); } catch { /* aborted / already gone */ } };

export function createShim({ endpointFile = process.env.MOKA_ENDPOINT_FILE || defaultEndpointPath(), fetchFn = fetch, clientId = `c_${crypto.randomUUID().replaceAll('-', '')}` } = {}) {
  const server = new McpServer({ name: 'moka-desktop', version: '0.0.0' });
  const text = (obj, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(obj) }], isError });
  async function call(tool, args) {
    const ep = readEndpoint(endpointFile);
    if (!ep) return text({ error: { code: 'app_not_running', message: 'Moka Desktop is not running. Start the app, then retry.' } }, true);
    let res;
    try {
      res = await fetchFn(`http://127.0.0.1:${ep.port}/v1/call`, {
        method: 'POST', headers: { authorization: `Bearer ${ep.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ tool, args, clientId }), signal: AbortSignal.timeout(5000),
      });
    } catch { return text({ error: { code: 'app_unreachable', message: 'Moka Desktop did not respond.' } }, true); }
    if (!res.ok) {
      await drain(res); // release the non-2xx body inside the same bounded signal
      return text({ error: { code: `http_${res.status}`, message: 'Moka Desktop rejected the request.' } }, true);
    }
    let body;
    try { body = await res.json(); } catch { return text({ error: { code: 'app_unreachable', message: 'Moka Desktop did not respond.' } }, true); }
    return body?.ok ? text(body.result) : text({ error: body.error }, true);
  }
  // MCP connection ended: release ONLY this client's registration via the fixed disconnect path (an already
  // accepted bubble keeps its original hold and auto-clears). Never moka_stop (that would cut off another AI client).
  // Best effort, bounded by AbortSignal; silent if the app is absent/unreachable (that is not a shutdown failure).
  async function disconnect() {
    const ep = readEndpoint(endpointFile);
    if (!ep) return false;
    try {
      const res = await fetchFn(`http://127.0.0.1:${ep.port}/v1/disconnect`, {
        method: 'POST', headers: { authorization: `Bearer ${ep.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientId }), signal: AbortSignal.timeout(2000),
      });
      await drain(res); // consume the response body so no undici socket/stream is left half-read at exit
      return res.ok;
    } catch { return false; }
  }
  for (const t of TOOLS) server.tool(t.name, t.description, t.shape, async (args) => call(t.name, args ?? {}));
  return { server, call, disconnect, clientId };
}

// Bounded, idempotent shutdown. Previously EOF/close -> fetch(/v1/disconnect) -> process.exit(0) tore the
// process down while libuv/undici/stdio handles could still be closing. A Windows run reported
// `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c` at exit; the causal link to the
// forced exit is a leading HYPOTHESIS only (not reproduced on Windows, not claimed fixed). Order:
//  1. a watchdog is armed FIRST and stays REF'd while cleanup runs: an unresolved Promise alone does not keep Node
//     alive, so an unref'd timer would let a never-settling disconnect/close silently exit 0 (Codex round 2);
//  2. notify the app once (best effort; app absent/unreachable is NOT a failure; body drained, 2s AbortSignal);
//  3. close the SDK server/transport and release stdin — a failure here IS a shutdown failure (stderr, non-zero);
//  4. set exitCode (never overwriting an existing non-zero one), THEN unref the watchdog so the loop drains naturally.
// If the watchdog fires, natural exit did not happen: that is abnormal and exits non-zero. stdout stays MCP-only;
// diagnostics go to stderr and never include tokens, ports or request bodies.
export function createShutdown({ server, disconnect, stdin = process.stdin, proc = process, exit = (c) => process.exit(c), setTimer = setTimeout, fallbackMs = 3000, log = (m) => process.stderr.write(`${m}\n`) }) {
  let done = null;
  let failed = false;
  const code = () => (proc.exitCode ? proc.exitCode : (failed ? 1 : 0));
  return function shutdown() {
    if (done) return done;
    const t = setTimer(() => {
      log('moka-mcp: shutdown did not complete naturally; forcing exit');
      failed = true;
      exit(code());
    }, fallbackMs);
    done = (async () => {
      await Promise.resolve().then(disconnect).catch(() => false);
      try { await server.close(); } catch (e) { failed = true; log(`moka-mcp: SDK close failed (${e?.name ?? 'Error'})`); }
      try { stdin.pause(); stdin.destroy?.(); } catch (e) { failed = true; log(`moka-mcp: stdin release failed (${e?.name ?? 'Error'})`); }
      proc.exitCode = code();
      t?.unref?.(); // cleanup finished: only now may the process exit naturally without the watchdog
    })();
    return done;
  };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('moka-mcp-stdio.mjs')) {
  const { server, disconnect } = createShim();
  const transport = new StdioServerTransport();
  const shutdown = createShutdown({ server, disconnect });
  // McpServer.connect() installs its own transport.onclose, so hook the protocol-level callback instead.
  server.server.onclose = () => { shutdown(); };
  // StdioServerTransport does not watch for stdin EOF (client gone): do it here so the registration is released.
  process.stdin.once('end', () => { shutdown(); });
  process.stdin.once('close', () => { shutdown(); });
  await server.connect(transport);
}

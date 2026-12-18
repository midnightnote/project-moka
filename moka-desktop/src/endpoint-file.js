// Discovery file so a stdio MCP shim can find the running app without the user editing tokens or ports.
// Location is per-OS-user (%LOCALAPPDATA% / XDG state) and written 0600. Holds {port, token, pid}; the token is
// per-launch and dies with the app. The file is removed on shutdown; a stale file (dead pid) is ignored.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function defaultEndpointPath(env = process.env, platform = process.platform) {
  const base = platform === 'win32'
    ? (env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : (env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'));
  return path.join(base, 'MokaDesktop', 'endpoint.json');
}

export function writeEndpoint(file, { port, token, pid = process.pid }) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, port, token, pid }), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function removeEndpoint(file, pid = process.pid) {
  try {
    const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (cur.pid === pid) fs.unlinkSync(file); // never delete another instance's file
  } catch { /* already gone */ }
}

export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** Returns {port, token} or null (missing / malformed / stale). */
export function readEndpoint(file) {
  try {
    const e = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Number.isInteger(e.port) || e.port < 1 || e.port > 65535 || typeof e.token !== 'string' || !Number.isInteger(e.pid)) return null;
    if (!pidAlive(e.pid)) return null;
    return { port: e.port, token: e.token };
  } catch { return null; }
}

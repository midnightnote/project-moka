// Codex P2-2: createShutdown must not hide real shutdown failures behind exit 0, must be bounded even if
// cleanup never settles, idempotent, and must release HTTP response bodies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShutdown, createShim } from '../mcp/moka-mcp-stdio.mjs';

function harness({ close = async () => {}, disconnect = async () => true, exitCode } = {}) {
  const logs = []; const exits = []; const timers = []; const proc = { exitCode };
  const stdin = { paused: 0, destroyed: 0, pause() { this.paused += 1; }, destroy() { this.destroyed += 1; } };
  let closes = 0; let disconnects = 0;
  const shutdown = createShutdown({
    server: { close: () => { closes += 1; return close(); } }, disconnect: () => { disconnects += 1; return disconnect(); },
    stdin, proc, exit: (c) => exits.push(c), log: (m) => logs.push(m),
    setTimer: (f, ms) => { const t = { f, ms, unrefd: false, unref() { this.unrefd = true; } }; timers.push(t); return t; },
  });
  return { shutdown, logs, exits, timers, proc, stdin, counts: () => ({ closes, disconnects }) };
}

test('normal: exitCode 0, no stderr, watchdog armed unref()d, no forced exit', async () => {
  const h = harness();
  await h.shutdown();
  assert.equal(h.proc.exitCode, 0); assert.deepEqual(h.logs, []); assert.deepEqual(h.exits, []);
  assert.equal(h.timers.length, 1); assert.equal(h.timers[0].unrefd, true);
  assert.equal(h.stdin.destroyed, 1);
});

test('app absent / unreachable disconnect is best effort, not a failure', async () => {
  for (const disconnect of [async () => false, async () => { throw new Error('ECONNREFUSED'); }, () => { throw new Error('sync'); }]) {
    const h = harness({ disconnect });
    await h.shutdown();
    assert.equal(h.proc.exitCode, 0); assert.deepEqual(h.logs, []);
  }
});

test('SDK close reject -> stderr diagnostic (no secret detail) and non-zero exitCode', async () => {
  const h = harness({ close: async () => { throw new Error('token=SECRET port=1234'); } });
  await h.shutdown();
  assert.equal(h.proc.exitCode, 1);
  assert.equal(h.logs.length, 1); assert.match(h.logs[0], /SDK close failed/); assert.doesNotMatch(h.logs[0], /SECRET|1234/);
  assert.equal(h.stdin.destroyed, 1, 'stdin still released');
});

test('existing non-zero exitCode is preserved (success path and fallback)', async () => {
  const h = harness({ exitCode: 7 });
  await h.shutdown();
  assert.equal(h.proc.exitCode, 7);
  h.timers[0].f(); assert.deepEqual(h.exits, [7]);
});

test('close never settles: watchdog was armed before cleanup and forces a NON-zero exit', async () => {
  const h = harness({ close: () => new Promise(() => {}) });
  const p = h.shutdown();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.timers.length, 1, 'armed before cleanup finished');
  assert.equal(h.counts().closes, 1);
  h.timers[0].f();
  assert.deepEqual(h.exits, [1]); assert.match(h.logs.at(-1), /did not complete naturally/);
  void p;
});

test('fallback after an otherwise clean shutdown still reports non-zero (natural exit failed)', async () => {
  const h = harness();
  await h.shutdown();
  h.timers[0].f();
  assert.deepEqual(h.exits, [1]);
});

test('duplicate EOF/close/onclose run cleanup once', async () => {
  const h = harness();
  const ps = [h.shutdown(), h.shutdown(), h.shutdown()];
  assert.ok(ps.every((p) => p === ps[0]));
  await ps[0];
  assert.deepEqual(h.counts(), { closes: 1, disconnects: 1 }); assert.equal(h.timers.length, 1);
});

test('disconnect and non-2xx call bodies are consumed', async () => {
  const consumed = [];
  const mkRes = (status, kind) => ({ ok: status < 300, status, arrayBuffer: async () => { consumed.push(kind); return new ArrayBuffer(0); }, json: async () => { consumed.push(kind); return { ok: true, result: {} }; } });
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moka-sd-')); const ep = path.join(dir, 'ep.json');
  const { writeEndpoint } = await import('../src/endpoint-file.js');
  writeEndpoint(ep, { port: 1, token: 't'.repeat(64) });
  let next;
  const shim = createShim({ endpointFile: ep, fetchFn: async () => next, clientId: 'client_zzzzzzzz' });
  next = mkRes(200, 'disc'); assert.equal(await shim.disconnect(), true);
  next = mkRes(500, 'err'); const r = await shim.call('moka_status', {});
  assert.equal(r.isError, true);
  next = { ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } };
  assert.equal((await shim.call('moka_status', {})).isError, true);
  assert.deepEqual(consumed, ['disc', 'err']);
  fs.rmSync(dir, { recursive: true, force: true });
});

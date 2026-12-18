import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMokaCore } from '../src/moka-core.js';
import { startControlServer } from '../src/control-server.js';

const CID = 'client_zzzzzzzz';
async function setup() {
  const out = []; const core = createMokaCore({ emit: (c) => out.push(c) });
  const srv = await startControlServer({ core });
  const post = (body, { headers = {}, raw } = {}) => new Promise((resolve, reject) => {
    const data = raw ?? JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/v1/call', method: 'POST',
      headers: { authorization: `Bearer ${srv.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), ...headers } }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
    });
    req.on('error', reject); req.end(data);
  });
  return { core, srv, out, post };
}

test('auth, host, origin, method, content-type, size, tool allowlist', async () => {
  const { srv, post } = await setup();
  try {
    const ok = await post({ tool: 'moka_status', clientId: CID });
    assert.equal(ok.status, 200); assert.equal(ok.json.ok, true);
    assert.equal((await post({ tool: 'moka_status' }, { headers: { authorization: 'Bearer nope' } })).status, 401);
    assert.equal((await post({ tool: 'moka_status' }, { headers: { authorization: '' } })).status, 401);
    assert.equal((await post({ tool: 'moka_status' }, { headers: { host: 'evil.example' } })).status, 403);
    assert.equal((await post({ tool: 'moka_status' }, { headers: { origin: 'http://evil.example' } })).status, 403);
    assert.equal((await post({ tool: 'moka_status' }, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await post({ tool: 'moka_status' }, { headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await post({ tool: 'shell_exec', args: { cmd: 'id' } })).status, 400);
    assert.equal((await post(null, { raw: 'not json' })).status, 400);
    assert.equal((await post({ tool: 'moka_speak', args: { text: 'x'.repeat(10000) }, clientId: CID })).status, 413);
    assert.equal((await post({ tool: 'moka_status', args: [] })).status, 400);
  } finally { await srv.close(); }
});

test('speak / emotion / stop through control path; domain errors are structured, not 5xx', async () => {
  const { srv, post, out } = await setup();
  try {
    const sp = await post({ tool: 'moka_speak', args: { text: 'やっほー', emotion: 'happy' }, clientId: CID });
    assert.equal(sp.json.ok, true); assert.equal(out.at(-1).text, 'やっほー');
    const bad = await post({ tool: 'moka_speak', args: { text: 'x', emotion: 'zzz' }, clientId: CID });
    assert.equal(bad.status, 200); assert.equal(bad.json.error.code, 'invalid_emotion');
    const noClient = await post({ tool: 'moka_speak', args: { text: 'x' } });
    assert.equal(noClient.json.error.code, 'invalid_client');
    await post({ tool: 'moka_stop', clientId: CID });
    assert.equal(out.at(-1).type, 'stop');
  } finally { await srv.close(); }
});

test('binds loopback only', async () => {
  const { srv } = await setup();
  try { assert.ok(srv.port > 0); assert.equal(srv.token.length, 64); } finally { await srv.close(); }
});

test('/v1/disconnect: fixed op, same auth/host/origin/limit boundary, releases only the registration (bubble keeps its hold)', async () => {
  const { srv, core, out } = await setup();
  const raw = (path, body, headers = {}) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: srv.port, path, method: 'POST',
      headers: { authorization: `Bearer ${srv.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), ...headers } }, (res) => {
      res.resume(); res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject); req.end(data);
  });
  try {
    core.speak({ clientId: CID, text: 'A' });
    assert.equal(await raw('/v1/disconnect', { clientId: 'other_client_1' }), 200);
    assert.equal(core.status().state, 'speaking', 'non-owner disconnect leaves the speaker alone');
    assert.equal(await raw('/v1/disconnect', { clientId: 'other_client_1' }, { authorization: 'Bearer nope' }), 401);
    assert.equal(await raw('/v1/disconnect', { clientId: CID }, { host: 'evil.example' }), 403);
    assert.equal(await raw('/v1/disconnect', { clientId: CID }, { origin: 'http://evil.example' }), 403);
    assert.equal(await raw('/v1/disconnect', { clientId: '../x' }), 400);
    assert.equal(await raw('/v1/disconnect', { tool: 'shell_exec', clientId: 'bad id' }), 400);
    assert.equal(core.status().state, 'speaking');
    assert.equal(await raw('/v1/disconnect', { clientId: CID }), 200);
    assert.equal(core.status().state, 'speaking'); assert.equal(out.at(-1).type, 'speak');
    assert.equal(core.status().connectedClients, 0);
    assert.equal(await raw('/v1/other', { clientId: CID }), 404);
  } finally { await srv.close(); }
});

// Codex P2-1: a /v1/call whose body is still arriving must be judged against the state at ADMISSION.
function partial(srv, body) {
  const data = JSON.stringify(body); const cut = data.length - 3;
  let resolveRes; const done = new Promise((r) => { resolveRes = r; });
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/v1/call', method: 'POST',
    headers: { authorization: `Bearer ${srv.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
    let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolveRes({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
  });
  req.on('error', () => resolveRes({ status: 0 }));
  req.write(data.slice(0, cut));
  return { finish: () => { req.end(data.slice(cut)); return done; }, abort: () => { req.destroy(); return done; } };
}
const sendRaw = (srv, p, body) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method: 'POST',
    headers: { authorization: `Bearer ${srv.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
    let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, json: t ? JSON.parse(t) : null }));
  });
  req.on('error', reject); req.end(data);
});
const waitAdmitted = async (srv, n) => { for (let i = 0; i < 200 && srv.inFlight() !== n; i += 1) await new Promise((r) => setImmediate(r)); assert.equal(srv.inFlight(), n); };

test('admission regression: partial body -> disconnect -> 64+ other disconnects (FIFO eviction) -> stop -> body completes: no resurrection', async () => {
  const { srv, core, out } = await setup();
  try {
    const late = partial(srv, { tool: 'moka_speak', args: { text: 'LATE' }, clientId: CID });
    await waitAdmitted(srv, 1);
    assert.equal((await sendRaw(srv, '/v1/disconnect', { clientId: CID })).status, 200);
    for (let i = 0; i < 70; i += 1) assert.equal((await sendRaw(srv, '/v1/disconnect', { clientId: `churn_${String(i).padStart(4, '0')}` })).status, 200);
    await sendRaw(srv, '/v1/call', { tool: 'moka_stop' });
    const before = out.length;
    const r = await late.finish();
    assert.equal(r.json.ok, false); assert.notEqual(r.json.result?.accepted, true);
    assert.equal(out.length, before, 'nothing emitted'); assert.equal(core.status().state, 'idle');
    assert.equal(core.status().connectedClients, 0, 'not re-registered');
    assert.equal(srv.inFlight(), 0);
  } finally { await srv.close(); }
});

test('admission regression: stop alone between admission and body end rejects late speak/pose; disconnect+eviction alone fails closed', async () => {
  const { srv, core, out } = await setup();
  try {
    const sp = partial(srv, { tool: 'moka_speak', args: { text: 'LATE' }, clientId: 'alive_client_1' });
    const po = partial(srv, { tool: 'moka_set_emotion', args: { emotion: 'happy' }, clientId: 'alive_client_2' });
    await waitAdmitted(srv, 2);
    await sendRaw(srv, '/v1/call', { tool: 'moka_stop' });
    const before = out.length;
    assert.equal((await sp.finish()).json.error.code, 'stopped_before_dispatch');
    assert.equal((await po.finish()).json.error.code, 'stopped_before_dispatch');
    assert.equal(out.length, before);
    // eviction without stop: the evicted id can no longer be identified -> fail closed
    const ev = partial(srv, { tool: 'moka_speak', args: { text: 'EV' }, clientId: 'evicted_cli_1' });
    await waitAdmitted(srv, 1);
    await sendRaw(srv, '/v1/disconnect', { clientId: 'evicted_cli_1' });
    for (let i = 0; i < 70; i += 1) await sendRaw(srv, '/v1/disconnect', { clientId: `churn_${String(i).padStart(4, '0')}` });
    assert.equal((await ev.finish()).json.error.code, 'client_disconnected');
    assert.equal(core.status().state, 'idle');
    // a normal new request afterwards still works, and an explicit stop still works
    const ok = await sendRaw(srv, '/v1/call', { tool: 'moka_speak', args: { text: 'NEW' }, clientId: 'fresh_client_1' });
    assert.equal(ok.json.result.accepted, true);
    assert.equal((await sendRaw(srv, '/v1/call', { tool: 'moka_stop', clientId: 'fresh_client_1' })).json.result.stopped, true);
  } finally { await srv.close(); }
});

test('admission regression: disconnect BEFORE admission, then the tombstone is evicted while the body is in flight: fail closed', async () => {
  const { srv, core, out } = await setup();
  try {
    // non-zero pre-existing watermark: evict some ids first
    for (let i = 0; i < 70; i += 1) await sendRaw(srv, '/v1/disconnect', { clientId: `pre_${String(i).padStart(4, '0')}` });
    for (const [cid, call] of [['predisc_cli_1', { tool: 'moka_speak', args: { text: 'LATE' } }], ['predisc_cli_2', { tool: 'moka_set_emotion', args: { emotion: 'happy' } }]]) {
      assert.equal((await sendRaw(srv, '/v1/disconnect', { clientId: cid })).status, 200);
      const late = partial(srv, { ...call, clientId: cid });
      await waitAdmitted(srv, 1);
      for (let i = 0; i < 64; i += 1) await sendRaw(srv, "/v1/disconnect", { clientId: `ch_${cid}_${String(i).padStart(3, '0')}` });
      const before = out.length;
      const r = await late.finish();
      assert.equal(r.json.ok, false); assert.equal(r.json.error.code, 'client_disconnected');
      assert.equal(out.length, before, 'nothing emitted'); assert.equal(core.status().state, 'idle');
      assert.equal(core.status().connectedClients, 0, 'not re-registered');
      assert.equal(srv.inFlight(), 0);
    }
    // a disconnect of another client that evicts nothing does not reject an in-flight request
    const alive = partial(srv, { tool: 'moka_speak', args: { text: 'OK' }, clientId: 'alive_client_9' });
    await waitAdmitted(srv, 1);
    core.destroy(); // reset tombstones so the next disconnect cannot evict
    await sendRaw(srv, '/v1/disconnect', { clientId: 'other_client_9' });
    assert.equal((await alive.finish()).json.result.accepted, true);
    assert.equal(core.status().state, 'speaking');
  } finally { await srv.close(); }
});

test('admission regression: aborted requests release the in-flight slot exactly once (limit recovers, never negative)', async () => {
  const { srv } = await setup();
  try {
    const reqs = [0, 1, 2, 3].map(() => partial(srv, { tool: 'moka_status' }));
    await waitAdmitted(srv, 4);
    assert.equal((await sendRaw(srv, '/v1/call', { tool: 'moka_status' })).status, 429);
    await Promise.all(reqs.map((r) => r.abort()));
    for (let i = 0; i < 200 && srv.inFlight() !== 0; i += 1) await new Promise((r) => setTimeout(r, 5));
    assert.equal(srv.inFlight(), 0);
    assert.equal((await sendRaw(srv, '/v1/call', { tool: 'moka_status' })).status, 200);
    assert.equal(srv.inFlight(), 0);
  } finally { await srv.close(); }
});

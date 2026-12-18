// REAL MCP protocol over stdio: SDK Client spawns the shim; initialize + tools/list + tools/call hit a real control server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createMokaCore } from '../src/moka-core.js';
import { startControlServer } from '../src/control-server.js';
import { writeEndpoint, removeEndpoint, readEndpoint } from '../src/endpoint-file.js';

const shim = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../mcp/moka-mcp-stdio.mjs');
const parse = (r) => JSON.parse(r.content[0].text);
async function connect(file) {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [shim], env: { ...process.env, MOKA_ENDPOINT_FILE: file } }));
  return client;
}

test('initialize, tools/list (fixed 5 tools, no fs/shell), call path, AI-absent errors, hold survives disconnect', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moka-ep-'));
  const file = path.join(dir, 'endpoint.json');
  const out = []; const core = createMokaCore({ emit: (c) => out.push(c) });
  const client = await connect(file); // app NOT running yet
  try {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['moka_character_get', 'moka_set_emotion', 'moka_speak', 'moka_status', 'moka_stop']);
    const down = await client.callTool({ name: 'moka_status', arguments: {} });
    assert.equal(down.isError, true); assert.equal(parse(down).error.code, 'app_not_running');

    const srv = await startControlServer({ core });
    writeEndpoint(file, { port: srv.port, token: srv.token });
    assert.deepEqual(Object.keys(readEndpoint(file)).sort(), ['port', 'token']);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'endpoint file is owner-only');

    assert.equal(parse(await client.callTool({ name: 'moka_status', arguments: {} })).state, 'idle');
    const sp = await client.callTool({ name: 'moka_speak', arguments: { text: 'こんにちは、モカだよ', emotion: 'happy' } });
    assert.equal(sp.isError, false); assert.equal(out.at(-1).type, 'speak'); assert.equal(out.at(-1).emotion, 'happy');
    const ps = await client.callTool({ name: 'moka_set_emotion', arguments: { emotion: 'curious', gaze: { x: 0.5, y: -0.2 }, motion: 'tilt' } });
    assert.equal(ps.isError, false); assert.equal(out.at(-1).type, 'pose');
    const badArgs = await client.callTool({ name: 'moka_speak', arguments: { text: 'x', emotion: 'angry' } }).catch((e) => ({ isError: true, e }));
    assert.equal(badArgs.isError, true);
    assert.equal((await client.callTool({ name: 'moka_character_get', arguments: {} })).isError, false);
    await client.callTool({ name: 'moka_stop', arguments: {} });
    assert.equal(out.at(-1).type, 'stop');

    await client.callTool({ name: 'moka_speak', arguments: { text: '切断テスト', holdMs: 1500 } });
    await client.close(); //: disconnect releases the registration but the accepted bubble keeps its hold
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(out.at(-1).type, 'speak'); assert.equal(core.status().state, 'speaking');
    assert.equal(core.status().connectedClients, 0);
    await new Promise((r) => setTimeout(r, 1400));
    assert.equal(out.at(-1).type, 'clear'); assert.equal(core.status().state, 'idle');
    removeEndpoint(file);
    assert.equal(readEndpoint(file), null);
    await srv.close();
  } finally { await client.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('two real stdio clients: no disconnect stops the owner early; bubble auto-clears at hold; explicit moka_stop still works', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moka-ep2-'));
  const file = path.join(dir, 'endpoint.json');
  const out = []; const core = createMokaCore({ emit: (c) => out.push(c) });
  const srv = await startControlServer({ core });
  writeEndpoint(file, { port: srv.port, token: srv.token });
  const a = await connect(file); const b = await connect(file);
  const settle = () => new Promise((r) => setTimeout(r, 400));
  try {
    await a.callTool({ name: 'moka_speak', arguments: { text: 'Aが話している', holdMs: 2500 } });
    assert.equal(core.status().state, 'speaking');
    await b.callTool({ name: 'moka_status', arguments: {} });
    const busy = parse(await b.callTool({ name: 'moka_speak', arguments: { text: 'B' } }));
    assert.equal(busy.error.code, 'busy');
    const before = out.length;
    await b.close(); await settle(); // B (non-owner) goes away
    assert.equal(core.status().state, 'speaking', "A's bubble survives B's disconnect");
    assert.ok(!out.slice(before).some((c) => c.type === 'stop' || c.type === 'clear'));
    await a.close(); await settle(); // A (owner) goes away: bubble stays until its original hold
    assert.equal(core.status().state, 'speaking');
    assert.ok(!out.slice(before).some((c) => c.type === 'stop' || c.type === 'clear'));
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal(core.status().state, 'idle'); assert.equal(out.at(-1).type, 'clear');

    // moka_stop remains an explicit emergency stop usable by any client
    const c = await connect(file); const d = await connect(file);
    try {
      await c.callTool({ name: 'moka_speak', arguments: { text: 'Cが話す' } });
      await d.callTool({ name: 'moka_stop', arguments: {} });
      assert.equal(core.status().state, 'idle');
    } finally { await c.close().catch(() => {}); await d.close().catch(() => {}); }
  } finally { await a.close().catch(() => {}); await b.close().catch(() => {}); await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('zod4 schemas: tools/list exposes JSON schemas with bounds; invalid input is rejected as an MCP error, not forwarded', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moka-ep-'));
  const file = path.join(dir, 'endpoint.json');
  const out = []; const core = createMokaCore({ emit: (c) => out.push(c) });
  const srv = await startControlServer({ core });
  writeEndpoint(file, { port: srv.port, token: srv.token });
  const client = await connect(file);
  try {
    const tools = (await client.listTools()).tools;
    const speak = tools.find((t) => t.name === 'moka_speak').inputSchema;
    assert.equal(speak.type, 'object');
    assert.deepEqual(speak.required, ['text']);
    assert.equal(speak.properties.holdMs.maximum, 20000);
    assert.ok(Array.isArray(speak.properties.emotion.enum));
    const before = out.length;
    for (const args of [{}, { text: '' }, { text: 'x', holdMs: 999999 }, { text: 'x', emotion: 'nope' }, { text: 'x', extra: 1, holdMs: 1.5 }]) {
      let res; try { res = await client.callTool({ name: 'moka_speak', arguments: args }); } catch (e) { res = { isError: true, thrown: e.message }; }
      assert.equal(res.isError, true, JSON.stringify(args));
    }
    const g = await client.callTool({ name: 'moka_set_emotion', arguments: { gaze: { x: 5, y: 0 } } });
    assert.equal(g.isError, true);
    assert.equal(out.length, before, 'invalid input never reaches the core');
  } finally { await client.close(); await srv.close(); removeEndpoint(file); }
});

// Raw child process (no SDK client wrapper) so exit code, STDERR and exit latency are observable.
import { spawn } from 'node:child_process';
function rawShim(file) {
  const child = spawn(process.execPath, [shim], { env: { ...process.env, MOKA_ENDPOINT_FILE: file }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = ''; let buf = '';
  const pending = new Map();
  child.stdout.on('data', (d) => {
    stdout += d; buf += d;
    let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); const m = JSON.parse(line); pending.get(m.id)?.(m); }
  });
  child.stderr.on('data', (d) => { stderr += d; });
  const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
  let id = 0;
  const rpc = (method, params) => new Promise((r) => { id += 1; pending.set(id, r); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const init = async () => {
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  };
  return { child, rpc, init, exited, out: () => stdout, err: () => stderr };
}
const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`no exit within ${ms}ms`)), ms))]);

test('short-lived stdio client: speak -> immediate EOF -> natural exit 0, empty STDERR, bubble kept for holdMs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moka-raw-'));
  const file = path.join(dir, 'endpoint.json');
  const out = []; const core = createMokaCore({ emit: (c) => out.push(c) });
  const srv = await startControlServer({ core });
  writeEndpoint(file, { port: srv.port, token: srv.token });
  try {
    const s = rawShim(file);
    await s.init();
    const r = await s.rpc('tools/call', { name: 'moka_speak', arguments: { text: 'こんにちは！', emotion: 'happy', holdMs: 2000 } });
    assert.equal(r.result.isError, false);
    const t0 = Date.now();
    s.child.stdin.end(); s.child.stdin.end(); // duplicate EOF is harmless
    const ex = await within(s.exited, 2500);
    assert.deepEqual(ex, { code: 0, signal: null }); assert.equal(s.err(), '');
    assert.ok(Date.now() - t0 < 2500, 'bounded exit');
    for (const line of s.out().trim().split('\n')) assert.equal(JSON.parse(line).jsonrpc, '2.0'); // stdout is MCP-only
    assert.equal(core.status().state, 'speaking'); assert.equal(out.at(-1).emotion, 'happy');
    await new Promise((res) => setTimeout(res, 2100 - (Date.now() - t0) + 200));
    assert.equal(core.status().state, 'idle'); assert.equal(out.at(-1).type, 'clear');
    // next short-lived client can intentionally replace a held bubble via interrupt
    core.speak({ clientId: 'client_holder00', text: 'held', holdMs: 20000 });
    const s2 = rawShim(file); await s2.init();
    const busy = await s2.rpc('tools/call', { name: 'moka_speak', arguments: { text: 'next' } });
    assert.equal(JSON.parse(busy.result.content[0].text).error.code, 'busy');
    const ok = await s2.rpc('tools/call', { name: 'moka_speak', arguments: { text: 'next', interrupt: true } });
    assert.equal(ok.result.isError, false); assert.equal(out.at(-1).text, 'next');
    s2.child.stdin.end(); assert.deepEqual(await within(s2.exited, 2500), { code: 0, signal: null });
    core.stop({});
  } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('EOF with app absent / unreachable: shim still exits 0 quickly with empty STDERR', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moka-raw2-'));
  const file = path.join(dir, 'endpoint.json');
  try {
    const a = rawShim(file); await a.init(); // no endpoint file
    a.child.stdin.end();
    assert.deepEqual(await within(a.exited, 2500), { code: 0, signal: null }); assert.equal(a.err(), '');
    const net = await import('node:net');
    const probe = net.createServer(); await new Promise((r) => probe.listen(0, '127.0.0.1', r));
    const deadPort = probe.address().port; await new Promise((r) => probe.close(r));
    writeEndpoint(file, { port: deadPort, token: 'x'.repeat(43) });
    const b = rawShim(file); await b.init();
    const res = await b.rpc('tools/call', { name: 'moka_status', arguments: {} });
    assert.equal(JSON.parse(res.result.content[0].text).error.code, 'app_unreachable');
    b.child.stdin.end();
    assert.deepEqual(await within(b.exited, 3500), { code: 0, signal: null }); assert.equal(b.err(), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('EOF while a tool call is in flight: late speak does not resurrect after disconnect; exit 0', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moka-raw3-'));
  const file = path.join(dir, 'endpoint.json');
  const out = []; const core = createMokaCore({ emit: (c) => out.push(c) });
  const srv = await startControlServer({ core });
  writeEndpoint(file, { port: srv.port, token: srv.token });
  try {
    const s = rawShim(file); await s.init();
    s.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'moka_speak', arguments: { text: 'race', holdMs: 1000 } } })}\n`);
    s.child.stdin.end();
    assert.deepEqual(await within(s.exited, 3000), { code: 0, signal: null }); assert.equal(s.err(), '');
    // either the speak landed before the disconnect (and then auto-clears at hold) or it was rejected; never stuck
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal(core.status().state, 'idle'); assert.equal(core.status().connectedClients, 0);
  } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

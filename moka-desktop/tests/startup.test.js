// awaitStartup with fake Electron objects: success / load failure / timeout / crash / premature close / renderer error / late ready.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { awaitStartup } from '../src/startup.js';

function fakes({ loadURL } = {}) {
  const wc = new EventEmitter();
  const win = Object.assign(new EventEmitter(), { webContents: wc, loadURL: loadURL ?? (async () => {}) });
  const ipcMain = new EventEmitter();
  const timers = [];
  const setTimer = (f, ms) => { const t = { f, ms, cleared: false }; timers.push(t); return t; };
  const clearTimer = (t) => { t.cleared = true; };
  const ready = (info, sender = wc) => ipcMain.emit('moka:ready', { sender }, info);
  return { win, wc, ipcMain, timers, setTimer, clearTimer, ready };
}
const run = (f, extra = {}) => awaitStartup({ win: f.win, ipcMain: f.ipcMain, pageUrl: 'http://127.0.0.1:1/x', timeoutMs: 1234, setTimer: f.setTimer, clearTimer: f.clearTimer, ...extra });
const tick = () => new Promise((r) => setImmediate(r));

test('success: loads, calls onLoaded once, resolves with sanitised info, clears timer and listeners', async () => {
  const f = fakes(); let loaded = 0;
  const p = run(f, { onLoaded: () => { loaded += 1; } });
  await tick();
  f.ready({ assetsLoaded: true, images: 5, imagesLoaded: 5, junk: 'x' });
  const r = await p;
  assert.deepEqual(r, { ok: true, info: { assetsLoaded: true, images: 5, imagesLoaded: 5, error: undefined } });
  assert.equal(loaded, 1); assert.equal(f.timers[0].ms, 1234); assert.equal(f.timers[0].cleared, true);
  assert.equal(f.ipcMain.listenerCount('moka:ready'), 0); assert.equal(f.wc.listenerCount('did-fail-load'), 0); assert.equal(f.win.listenerCount('closed'), 0);
});

test('ready from a different webContents is ignored (timeout still bounds the wait)', async () => {
  const f = fakes(); const p = run(f); await tick();
  f.ready({ assetsLoaded: true }, new EventEmitter());
  f.timers[0].f();
  assert.equal((await p).code, 'ready_timeout');
});

test('timeout: no ready report => ready_timeout, listeners removed, late ready is ignored', async () => {
  const f = fakes(); const p = run(f); await tick();
  f.timers[0].f();
  const r = await p;
  assert.equal(r.ok, false); assert.equal(r.code, 'ready_timeout');
  assert.equal(f.ipcMain.listenerCount('moka:ready'), 0);
  f.ready({ assetsLoaded: true }); // late: nobody listens, nothing throws
});

test('load failure: loadURL rejects, and did-fail-load (main frame only)', async () => {
  let f = fakes({ loadURL: async () => { throw new Error('ERR_CONNECTION_REFUSED'); } });
  let r = await run(f); assert.equal(r.code, 'load_failed'); assert.match(r.detail, /CONNECTION_REFUSED/);
  f = fakes({ loadURL: () => new Promise(() => {}) }); const p = run(f); await tick();
  f.wc.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://x', false); // subframe: ignored
  f.wc.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://x', true);
  r = await p; assert.equal(r.code, 'load_failed');
});

test('hanging loadURL is still bounded by the timeout', async () => {
  const f = fakes({ loadURL: () => new Promise(() => {}) }); const p = run(f); await tick();
  f.timers[0].f(); assert.equal((await p).code, 'ready_timeout');
});

test('renderer crash and premature window close are explicit codes', async () => {
  let f = fakes(); let p = run(f); await tick();
  f.wc.emit('render-process-gone', {}, { reason: 'crashed' });
  let r = await p; assert.equal(r.code, 'renderer_crashed'); assert.equal(r.detail, 'crashed');
  f = fakes(); p = run(f); await tick(); f.win.emit('closed');
  assert.equal((await p).code, 'window_closed');
});

test('renderer reports an error => renderer_error (not success); onLoaded not required to be called after failure', async () => {
  const f = fakes({ loadURL: () => new Promise((r) => setTimeout(r, 20)) }); let loaded = 0;
  const p = run(f, { onLoaded: () => { loaded += 1; } }); await tick();
  f.ready({ assetsLoaded: false, error: 'boom' });
  const r = await p; assert.equal(r.code, 'renderer_error'); assert.equal(r.detail, 'boom');
  await new Promise((res) => setTimeout(res, 40)); assert.equal(loaded, 0);
});

test('order: ready BEFORE loadURL resolves still runs onLoaded exactly once, then succeeds', async () => {
  let release; const f = fakes({ loadURL: () => new Promise((r) => { release = r; }) }); let loaded = 0; const order = [];
  const p = run(f, { onLoaded: () => { loaded += 1; order.push('loaded'); } });
  await tick();
  f.ready({ assetsLoaded: true, images: 1, imagesLoaded: 1 }); order.push('ready');
  await tick(); assert.equal(loaded, 0, 'window not shown before loadURL resolved');
  release(); const r = await p;
  assert.equal(r.ok, true); assert.equal(loaded, 1); assert.deepEqual(order, ['ready', 'loaded']);
});

test('order: loadURL resolves first, then ready => onLoaded once, ok only after ready', async () => {
  const f = fakes(); let loaded = 0; let done = false;
  const p = run(f, { onLoaded: () => { loaded += 1; } }); p.then(() => { done = true; });
  await tick(); await tick(); assert.equal(loaded, 1); assert.equal(done, false);
  f.ready({ assetsLoaded: true }); assert.equal((await p).ok, true); assert.equal(loaded, 1);
});

test('ready received but loadURL later fails => load_failed, never ok; onLoaded not run', async () => {
  let rej; const f = fakes({ loadURL: () => new Promise((_, r) => { rej = r; }) }); let loaded = 0;
  const p = run(f, { onLoaded: () => { loaded += 1; } }); await tick();
  f.ready({ assetsLoaded: true }); rej(new Error('ERR_CONNECTION_REFUSED'));
  assert.equal((await p).code, 'load_failed'); assert.equal(loaded, 0);
});

test('onLoaded throwing is a startup failure, not a hang', async () => {
  const f = fakes(); const p = run(f, { onLoaded: () => { throw new Error('boom'); } });
  assert.equal((await p).code, 'load_failed');
});

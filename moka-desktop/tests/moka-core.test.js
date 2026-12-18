import test from 'node:test';
import assert from 'node:assert/strict';
import { createMokaCore, MokaError } from '../src/moka-core.js';
import { sanitizeText, LIMITS } from '../src/limits.js';

const A = 'client_aaaaaaaa'; const B = 'client_bbbbbbbb';
function make() {
  let t = 0; const timers = []; const out = [];
  const core = createMokaCore({ emit: (c) => out.push(c), now: () => t,
    setTimer: (f, ms) => { timers.push({ f, at: t + ms }); return timers.length; }, clearTimer: (h) => { if (timers[h - 1]) timers[h - 1].f = null; } });
  const advance = (ms) => { t += ms; for (const x of timers) if (x.f && x.at <= t) { const f = x.f; x.f = null; f(); } };
  return { core, out, advance };
}
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof MokaError); return e.code; } return null; };

test('idle without any client; status never claims display readiness by itself', () => {
  const { core } = make();
  const s = core.status();
  assert.equal(s.state, 'idle'); assert.equal(s.connectedClients, 0);
  assert.equal(s.display.rendererReady, false);
  assert.deepEqual(s.capabilities, { text: true, voice: false, personalMemory: false, officialDiary: false });
});

test('speak emits bounded sanitised command, auto-clears after hold', () => {
  const { core, out, advance } = make();
  const r = core.speak({ clientId: A, text: `こん‮にちは\n${'あ'.repeat(500)}`, emotion: 'happy', holdMs: 2000 });
  assert.equal(Array.from(r.text).length, LIMITS.maxTextChars);
  assert.ok(!/[‮\n]/.test(r.text));
  assert.equal(out.at(-1).type, 'speak');
  advance(2001);
  assert.equal(out.at(-1).type, 'clear'); assert.equal(core.status().state, 'idle');
});

test('validation: bad emotion/text/holdMs clamp/client id', () => {
  const { core } = make();
  assert.equal(code(() => core.speak({ clientId: A, text: '   ' })), 'invalid_text');
  assert.equal(code(() => core.speak({ clientId: A, text: 'x', emotion: 'angry' })), 'invalid_emotion');
  assert.equal(code(() => core.speak({ clientId: '../x', text: 'x' })), 'invalid_client');
  assert.equal(core.speak({ clientId: A, text: 'x', holdMs: 10 ** 9 }).holdMs, LIMITS.maxHoldMs);
  assert.equal(code(() => core.setEmotion({ clientId: A, gaze: { x: NaN, y: 0 } })), 'invalid_gaze');
  assert.equal(code(() => core.setEmotion({ clientId: A, motion: 'rm -rf' })), 'invalid_motion');
});

test('one-shot motion: setEmotion/speak accept jump/clone/shake objects independent of emotion, reject bad values', () => {
  const { core, out } = make();
  const pose = core.setEmotion({ clientId: A, motion: { type: 'jump', width: 25, speed: 2 } });
  assert.deepEqual(pose.motion, { type: 'jump', width: 25, speed: 2, cycles: 1 });
  assert.equal(pose.emotion, null); // current emotion is left untouched
  assert.deepEqual(out.at(-1).motion, { type: 'jump', width: 25, speed: 2, cycles: 1 });

  const spoken = core.speak({ clientId: A, text: 'ええっ！？', emotion: 'surprised', motion: { type: 'shake', width: 4, speed: 18, cycles: 3 } });
  assert.equal(spoken.accepted, true);
  assert.deepEqual(out.at(-1).motion, { type: 'clone', width: 4, speed: 18, cycles: 3 }); // shake is a clone alias

  assert.equal(code(() => core.setEmotion({ clientId: A, motion: { type: 'jump', width: Number.NaN } })), 'invalid_motion');
  assert.equal(code(() => core.setEmotion({ clientId: A, motion: { type: 'jump', speed: 0 } })), 'invalid_motion');
  assert.equal(code(() => core.setEmotion({ clientId: A, motion: { type: 'jump', width: -1 } })), 'invalid_motion');
  assert.equal(code(() => core.setEmotion({ clientId: A, motion: { type: 'levitate' } })), 'invalid_motion');
  assert.equal(code(() => core.setEmotion({ clientId: A, motion: { type: 'jump', cycles: 10_000 } })), 'invalid_motion');
});

test('one-shot motion: omitted motion is NOT emitted (renderer keeps playing), explicit none is; return shape unchanged', () => {
  const { core, out } = make();
  const pose = core.setEmotion({ clientId: A, emotion: 'happy' });
  assert.equal(pose.motion, 'none'); // API return value unchanged
  assert.equal(out.at(-1).motion, undefined);
  assert.equal(core.setEmotion({ clientId: A, gaze: { x: 0.2, y: 0 } }).accepted, true);
  assert.equal(out.at(-1).motion, undefined);
  core.setEmotion({ clientId: A, motion: 'none' });
  assert.equal(out.at(-1).motion, 'none');
  core.speak({ clientId: A, text: 'a' });
  assert.equal(out.at(-1).motion, undefined);
});

test('one-shot motion: strict contract at the core (HTTP control path bypasses zod); invalid input emits nothing', () => {
  const { core, out } = make();
  core.setEmotion({ clientId: A, emotion: 'happy', motion: { type: 'jump' } });
  const before = out.length; const gen = core.generation;
  for (const motion of [
    { type: 'jump', width: '10' }, { type: 'jump', speed: true }, { type: 'jump', cycles: '2' },
    { type: 'jump', extra: 1 }, { type: 'toString' }, { type: '__proto__' }, null, [], 5,
    { type: 'jump', speed: 0.001 }, { type: 'jump', speed: 0.25, cycles: 2 },
  ]) {
    assert.equal(code(() => core.setEmotion({ clientId: A, emotion: 'sad', motion })), 'invalid_motion', JSON.stringify(motion));
    assert.equal(code(() => core.speak({ clientId: A, text: 'x', motion })), 'invalid_motion');
  }
  assert.equal(out.length, before, 'rejected requests emit nothing');
  assert.equal(core.generation, gen, 'rejected requests do not bump the generation');
  assert.equal(core.status().state, 'idle');
});

test('one-shot motion: MCP schema bounds match the core contract', async () => {
  const { TOOLS } = await import('../mcp/tools.js');
  const { ONE_SHOT_MOTION_DEFINITIONS: D } = await import('../../aituber/src/motion/one-shot-motion.js');
  assert.deepEqual([D.jump.maxWidth, D.jump.minSpeed, D.jump.maxSpeed, D.jump.maxCycles], [D.clone.maxWidth, D.clone.minSpeed, D.clone.maxSpeed, D.clone.maxCycles]);
  for (const name of ['moka_speak', 'moka_set_emotion']) {
    const schema = TOOLS.find((t) => t.name === name).shape.motion;
    assert.equal(schema.safeParse(undefined).success, true);
    assert.equal(schema.safeParse('none').success, true);
    assert.equal(schema.safeParse({ type: 'shake', width: 4, speed: 18, cycles: 3 }).success, true);
    for (const bad of [{ type: 'jump', extra: 1 }, { type: 'jump', width: '1' }, { type: 'jump', width: D.jump.maxWidth + 1 },
      { type: 'jump', speed: D.jump.minSpeed / 2 }, { type: 'jump', cycles: 1.5 }, { type: 'jump', cycles: D.jump.maxCycles + 1 }]) {
      assert.equal(schema.safeParse(bad).success, false, `${name} ${JSON.stringify(bad)}`);
    }
  }
});

test('ownership: second client is busy unless interrupt; stop is always allowed', () => {
  const { core, out } = make();
  core.speak({ clientId: A, text: 'a' });
  assert.equal(code(() => core.speak({ clientId: B, text: 'b' })), 'busy');
  assert.equal(code(() => core.setEmotion({ clientId: B, emotion: 'sad' })), 'busy');
  core.speak({ clientId: B, text: 'b', interrupt: true });
  assert.equal(out.at(-1).text, 'b');
  core.stop({ clientId: A });
  assert.equal(out.at(-1).type, 'stop'); assert.equal(core.status().ownerActive, false);
});

test('generation: a request prepared before stop is rejected afterwards (no stale speech after stop)', () => {
  const { core, out } = make();
  const g = core.status().generation;
  core.stop({});
  const n = out.length;
  assert.equal(code(() => core.speak({ clientId: A, text: 'late', expectedGeneration: g })), 'stale_generation');
  assert.equal(out.length, n);
  core.speak({ clientId: A, text: 'fresh', expectedGeneration: core.status().generation });
  assert.equal(out.at(-1).text, 'fresh');
});

test('generations are strictly increasing across all commands', () => {
  const { core, out } = make();
  core.speak({ clientId: A, text: 'a' }); core.setEmotion({ clientId: A, emotion: 'sad' }); core.stop({}); core.speak({ clientId: B, text: 'b' });
  const gens = out.map((c) => c.generation);
  assert.deepEqual(gens, [...gens].sort((x, y) => x - y)); assert.equal(new Set(gens).size, gens.length);
});

test('disconnect of the owner keeps the accepted bubble until its ORIGINAL hold, then auto-clears', () => {
  const { core, out, advance } = make();
  const r = core.speak({ clientId: A, text: 'a', holdMs: 20000 });
  advance(100);
  const n = out.length;
  core.disconnect(A);
  assert.equal(out.length, n, 'disconnect emits nothing');
  assert.equal(core.status().state, 'speaking'); assert.equal(core.status().connectedClients, 0);
  assert.equal(core.status().ownerActive, true, 'ownership lease kept until its original expiry');
  advance(19899); assert.equal(core.status().state, 'speaking');
  advance(1); // exactly 20000ms after speak: not extended
  assert.equal(out.at(-1).type, 'clear'); assert.equal(out.at(-1).speechId, r.speechId);
  assert.equal(core.status().state, 'idle'); assert.equal(core.status().ownerActive, false);
  for (let i = 0; i < 20; i += 1) core.setEmotion({ clientId: `client_${String(i).padStart(8, '0')}`, emotion: 'happy' });
  assert.ok(core.status().connectedClients <= LIMITS.maxClients);
});

test('after owner disconnect: other client is busy until expiry, interrupt and explicit stop still work', () => {
  const { core, out, advance } = make();
  core.speak({ clientId: A, text: 'a', holdMs: 5000 });
  core.disconnect(A);
  assert.equal(code(() => core.speak({ clientId: B, text: 'b' })), 'busy');
  const rb = core.speak({ clientId: B, text: 'b', interrupt: true, holdMs: 3000 });
  assert.equal(out.at(-1).text, 'b');
  advance(5000); // A's old timer must not clear B's speech
  assert.equal(out.filter((c) => c.type === 'clear').length, 1); assert.equal(out.at(-1).speechId, rb.speechId);
  const { core: c2, out: o2, advance: adv2 } = make();
  c2.speak({ clientId: A, text: 'a', holdMs: 5000 }); c2.disconnect(A);
  c2.stop({}); assert.equal(o2.at(-1).type, 'stop'); assert.equal(c2.status().state, 'idle');
  adv2(10000); assert.equal(o2.filter((c) => c.type === 'clear').length, 0);
});

test('disconnected client id: late in-flight requests are rejected, never re-registered; stop still honoured; duplicate disconnect idempotent', () => {
  const { core, out } = make();
  core.disconnect(A); core.disconnect(A); core.disconnect('../bad'); core.disconnect(undefined);
  const n = out.length;
  assert.equal(code(() => core.speak({ clientId: A, text: 'late' })), 'client_disconnected');
  assert.equal(code(() => core.setEmotion({ clientId: A, emotion: 'sad' })), 'client_disconnected');
  assert.equal(out.length, n); assert.equal(core.status().connectedClients, 0);
  core.speak({ clientId: B, text: 'b' });
  core.stop({ clientId: A });
  assert.equal(out.at(-1).type, 'stop'); assert.equal(core.status().connectedClients, 1);
  for (let i = 0; i < 500; i += 1) core.disconnect(`client_${String(i).padStart(8, '0')}`); // bounded tombstones
  assert.equal(code(() => core.speak({ clientId: B, text: 'still ok' })), null);
});

test('sanitizeText', () => { assert.equal(sanitizeText(5), ''); assert.equal(sanitizeText(' a \t b '), 'a b'); });

test('disconnect: nobody\'s disconnect clears speech early; stale high-latency speak is rejected after stop', () => {
  const out = []; const core = createMokaCore({ emit: (c) => out.push(c) });
  const g0 = core.status().generation;
  core.speak({ clientId: A, text: 'A' });
  core.disconnect(B); core.disconnect(A);
  assert.equal(core.status().state, 'speaking'); assert.equal(out.at(-1).type, 'speak');
  const gA = core.generation;
  core.stop({});
  assert.equal(core.status().state, 'idle'); assert.ok(core.generation > gA && gA > g0);
  assert.throws(() => core.speak({ clientId: 'client_cccccccc', text: 'late', expectedGeneration: gA }), (e) => e.code === 'stale_generation');
  core.destroy();
});

test('speak -> pose -> hold expiry: clear gets a NEWER generation than the pose and carries the speechId', () => {
  const { core, out, advance } = make();
  const r = core.speak({ clientId: A, text: 'a', holdMs: 1000 });
  const pose = core.setEmotion({ clientId: A, emotion: 'sad' });
  advance(1000);
  const clear = out.at(-1);
  assert.equal(clear.type, 'clear'); assert.equal(clear.speechId, r.speechId);
  assert.ok(clear.generation > pose.generation, 'clear must not be older than the pose or the renderer drops it');
  assert.equal(core.status().state, 'idle');
});

test('old hold timer cannot clear a newer speech; stop cancels the timer', () => {
  const { core, out, advance } = make();
  core.speak({ clientId: A, text: 'one', holdMs: 1000 });
  core.speak({ clientId: A, text: 'two', holdMs: 5000 });
  advance(1000); assert.equal(core.status().state, 'speaking'); assert.notEqual(out.at(-1).type, 'clear');
  core.stop({ clientId: B }); // another client's stop
  advance(10000); assert.equal(out.filter((c) => c.type === 'clear').length, 0);
});

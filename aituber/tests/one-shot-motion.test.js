import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ONE_SHOT_DURATION_MS,
  ONE_SHOT_MOTION_DEFINITIONS,
  getOneShotMotionDurationMs,
  normalizeOneShotMotion,
  resolveOneShotMotionType,
  sampleOneShotMotion,
  sampleOneShotWaveform,
} from '../src/motion/one-shot-motion.js';

function near(actual, expected, tolerance = 0.000001) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} was not within ${tolerance} of ${expected}`);
}

test('resolveOneShotMotionType accepts jump/clone and the shake alias', () => {
  assert.equal(resolveOneShotMotionType('jump'), 'jump');
  assert.equal(resolveOneShotMotionType('clone'), 'clone');
  assert.equal(resolveOneShotMotionType('shake'), 'clone');
  assert.throws(() => resolveOneShotMotionType('bounce'), RangeError);
  assert.throws(() => resolveOneShotMotionType(123), TypeError);
});

test('normalizeOneShotMotion fills in defaults', () => {
  const normalized = normalizeOneShotMotion({ type: 'jump' });
  assert.equal(normalized.width, ONE_SHOT_MOTION_DEFINITIONS.jump.defaultWidth);
  assert.equal(normalized.speed, ONE_SHOT_MOTION_DEFINITIONS.jump.defaultSpeed);
  assert.equal(normalized.cycles, 1);
});

test('normalizeOneShotMotion rejects non-finite, negative, zero-speed, and out-of-range values', () => {
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', width: Number.NaN }), TypeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', width: Number.POSITIVE_INFINITY }), TypeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', width: -1 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', speed: 0 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', speed: -1 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', width: 10_000 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', speed: 10_000 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', cycles: 0 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', cycles: 1.5 }), TypeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', cycles: 1000 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'levitate' }), RangeError);
});

test('getOneShotMotionDurationMs matches basePeriodMs * cycles / speed', () => {
  const normalized = normalizeOneShotMotion({ type: 'clone', width: 4, speed: 18, cycles: 3 });
  const expected = (ONE_SHOT_MOTION_DEFINITIONS.clone.basePeriodMs * 3) / 18;
  near(getOneShotMotionDurationMs(normalized), expected);
});

test('jump sampler rises on the y axis only and returns to rest before finishing', () => {
  const normalized = normalizeOneShotMotion({ type: 'jump', width: 14, speed: 3.5, cycles: 1 });
  const period = ONE_SHOT_MOTION_DEFINITIONS.jump.basePeriodMs / normalized.speed;
  const start = sampleOneShotMotion(normalized, 0);
  const apex = sampleOneShotMotion(normalized, period * 0.5);
  const end = sampleOneShotMotion(normalized, period);

  near(start.x, 0);
  near(start.y, 0);
  assert.equal(start.done, false);
  near(apex.x, 0);
  near(apex.y, -14);
  near(end.y, 0);
});

test('clone sampler oscillates on the x axis only across multiple cycles', () => {
  const normalized = normalizeOneShotMotion({ type: 'clone', width: 4, speed: 18, cycles: 3 });
  const singleCycleMs = ONE_SHOT_MOTION_DEFINITIONS.clone.basePeriodMs / normalized.speed;
  const firstPeakRight = sampleOneShotMotion(normalized, singleCycleMs * 0.25);
  const secondCycleRight = sampleOneShotMotion(normalized, singleCycleMs * 1.25);

  near(firstPeakRight.x, 4);
  near(firstPeakRight.y, 0);
  near(secondCycleRight.x, 4);
  assert.equal(firstPeakRight.done, false);
  assert.equal(secondCycleRight.done, false);
});

test('sampler reports done and holds the rest position once the finite duration elapses', () => {
  const normalized = normalizeOneShotMotion({ type: 'jump', width: 14, speed: 3.5, cycles: 1 });
  const durationMs = getOneShotMotionDurationMs(normalized);
  const beforeEnd = sampleOneShotMotion(normalized, durationMs - 1);
  const atEnd = sampleOneShotMotion(normalized, durationMs);
  const longAfter = sampleOneShotMotion(normalized, durationMs + 10_000);

  assert.equal(beforeEnd.done, false);
  assert.equal(atEnd.done, true);
  near(atEnd.x, 0);
  near(atEnd.y, 0);
  assert.equal(longAfter.done, true);
  near(longAfter.x, 0);
  near(longAfter.y, 0);
});

test('strict contract: no coercion, own keys only, no prototype names/accessors', () => {
  for (const bad of [
    { type: 'jump', width: '10' }, { type: 'jump', speed: true }, { type: 'jump', cycles: '2' },
    { type: 'jump', width: null }, { type: 'jump', extra: 1 }, { type: 'toString' }, { type: 'constructor' },
    { type: '__proto__' }, Object.create({ type: 'jump' }), [], null, 'jump', undefined,
  ]) {
    assert.throws(() => normalizeOneShotMotion(bad), (e) => e instanceof TypeError || e instanceof RangeError, JSON.stringify(bad));
  }
  const accessor = { get type() { return 'jump'; } };
  assert.throws(() => normalizeOneShotMotion(accessor), TypeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', [Symbol('x')]: 1 }), TypeError);
  assert.throws(() => resolveOneShotMotionType('hasOwnProperty'), RangeError);
  const nullProto = Object.assign(Object.create(null), { type: 'clone' });
  assert.equal(normalizeOneShotMotion(nullProto).type, 'clone');
});

test('duration is bounded: tiny speed / many cycles cannot make an endless one-shot', () => {
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', speed: 0.0001 }), RangeError);
  assert.throws(() => normalizeOneShotMotion({ type: 'jump', speed: 0.25, cycles: 2 }), RangeError); // 11200ms
  const ok = normalizeOneShotMotion({ type: 'jump', speed: 0.25, cycles: 1 }); // 5600ms
  assert.ok(getOneShotMotionDurationMs(ok) <= MAX_ONE_SHOT_DURATION_MS);
  for (const type of ['jump', 'clone']) {
    const d = ONE_SHOT_MOTION_DEFINITIONS[type];
    assert.ok(d.basePeriodMs / d.minSpeed <= MAX_ONE_SHOT_DURATION_MS, `${type}: 1 cycle at minSpeed must be allowed`);
    assert.ok(getOneShotMotionDurationMs(normalizeOneShotMotion({ type, cycles: d.maxCycles })) <= MAX_ONE_SHOT_DURATION_MS);
  }
});

test('clone: one cycle has exactly one +width and one -width peak and ends at rest', () => {
  const n = normalizeOneShotMotion({ type: 'clone', width: 10, speed: 1, cycles: 1 });
  const total = getOneShotMotionDurationMs(n);
  let pos = 0; let neg = 0; const xs = [];
  for (let t = 0; t <= total; t += total / 400) xs.push(sampleOneShotMotion(n, t).x);
  for (let i = 1; i < xs.length - 1; i += 1) {
    if (xs[i] > xs[i - 1] && xs[i] >= xs[i + 1] && xs[i] > 0) pos += 1;
    if (xs[i] < xs[i - 1] && xs[i] <= xs[i + 1] && xs[i] < 0) neg += 1;
  }
  assert.equal(pos, 1); assert.equal(neg, 1);
  near(sampleOneShotMotion(n, total * 0.25).x, 10);
  near(sampleOneShotMotion(n, total * 0.75).x, -10);
  assert.equal(sampleOneShotMotion(n, total).x, 0);
});

test('demo explicit-loop preview shares the waveform (34/40 width, speed 1 unchanged)', async () => {
  const { sampleMotionPreview, MOTION_PREVIEW_DEFINITIONS: M } = await import('../demo/motion-preview-model.js');
  assert.equal(M.jump.defaultWidth, 34); assert.equal(M.clone.defaultWidth, 40);
  assert.equal(M.jump.defaultSpeed, 1); assert.equal(M.clone.defaultSpeed, 1);
  for (const [type, t] of [['jump', 350], ['jump', 700], ['clone', 450], ['clone', 1350]]) {
    const width = M[type].defaultWidth;
    const loop = sampleMotionPreview(type, t, {});
    const once = sampleOneShotMotion(normalizeOneShotMotion({ type, width, speed: 1 }), t);
    near(loop.x, once.x); near(loop.y, once.y);
    const p = (t / M[type].basePeriodMs) % 1;
    const w = sampleOneShotWaveform(type, p, width);
    near(loop.x, w.x); near(loop.y, w.y);
  }
  // explicit loop keeps going past one period; one-shot is done
  assert.notEqual(sampleMotionPreview('jump', 1400 + 700, {}).y, 0);
  assert.equal(sampleOneShotMotion(normalizeOneShotMotion({ type: 'jump', width: 34, speed: 1 }), 1400 + 700).done, true);
});

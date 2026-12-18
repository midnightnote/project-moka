// checkpoint B: the shared JSON contract (aituber/src/motion/one-shot-motion-contract.json)
// is the canonical source for the Python Live side (the shared contract). This test is the
// sync check on the JS side: it fails the moment the JSON and the hand-written JS definitions in
// one-shot-motion.js drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  MAX_ONE_SHOT_DURATION_MS,
  ONE_SHOT_MOTION_KEYS,
  ONE_SHOT_MOTION_DEFINITIONS,
  ONE_SHOT_MOTION_ALIASES,
  sampleOneShotWaveform,
  validateRootMotionFrame,
} from '../src/motion/one-shot-motion.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const contractPath = path.join(here, '../src/motion/one-shot-motion-contract.json');
const contract = JSON.parse(readFileSync(contractPath, 'utf8'));

test('shared one-shot motion contract JSON matches the JS definitions exactly', () => {
  assert.equal(contract.maxDurationMs, MAX_ONE_SHOT_DURATION_MS);
  assert.deepEqual(contract.keys, [...ONE_SHOT_MOTION_KEYS]);
  assert.deepEqual(contract.aliases, ONE_SHOT_MOTION_ALIASES);
  assert.deepEqual(contract.aliases, { shake: 'clone' });
  assert.deepEqual(Object.keys(contract.types).sort(), Object.keys(ONE_SHOT_MOTION_DEFINITIONS).sort());
  for (const [type, definition] of Object.entries(ONE_SHOT_MOTION_DEFINITIONS)) {
    assert.deepEqual(contract.types[type], definition, `contract.types.${type} must mirror ONE_SHOT_MOTION_DEFINITIONS.${type}`);
  }
});

test('root motion frame envelope uses strict shared normalization', () => {
  assert.equal(validateRootMotionFrame(null), null);
  assert.equal(validateRootMotionFrame(undefined), null);
  assert.deepEqual(validateRootMotionFrame({ motion: 'none', elapsedMs: 0 }), { motion: 'none', elapsedMs: 0 });
  assert.deepEqual(validateRootMotionFrame({ motion: { type: 'shake' }, elapsedMs: 17 }), {
    motion: { type: 'clone', width: 4, speed: 18, cycles: 1 }, elapsedMs: 17,
  });
  for (const elapsedMs of [null, undefined, true, false, '1', -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateRootMotionFrame({ motion: { type: 'jump' }, elapsedMs }));
  }
  for (const raw of [
    [], {}, { motion: 'none' }, { elapsedMs: 0 }, { motion: null, elapsedMs: 0 },
    { motion: 'none', elapsedMs: 0, extra: 1 },
    { motion: { type: 'jump', width: '14' }, elapsedMs: 0 },
    Object.create({ motion: 'none', elapsedMs: 0 }),
    { motion: 'none', get elapsedMs() { throw new Error('must not invoke accessor'); } },
    { motion: 'none', elapsedMs: 0, [Symbol('unknown')]: true },
  ]) {
    assert.throws(() => validateRootMotionFrame(raw), (e) => e instanceof TypeError || e instanceof RangeError);
  }
});

test('declared signed translation ranges contain the existing waveforms and reach their extrema', () => {
  for (const [type, definition] of Object.entries(ONE_SHOT_MOTION_DEFINITIONS)) {
    for (const width of [0, 0.001, 3.5, 14, 47.99, 48]) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let step = 0; step <= 1000; step++) {
        const { x, y } = sampleOneShotWaveform(type, step / 1000, width);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      for (const [actual, expected] of [
        [minX, definition.xRange[0] * width], [maxX, definition.xRange[1] * width],
        [minY, definition.yRange[0] * width], [maxY, definition.yRange[1] * width],
      ]) assert.ok(Math.abs(actual - expected) <= 0.000001, `${type} width=${width}`);
    }
  }
});

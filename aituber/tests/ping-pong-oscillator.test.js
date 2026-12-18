import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePingPongOscillator } from '../src/osc/ping-pong-oscillator.js';

function sample(elapsedMs, overrides = {}) {
  return samplePingPongOscillator({
    startValue: -10,
    endValue: 20,
    durationMs: 1000,
    elapsedMs,
    ...overrides,
  });
}

test('ping-pong oscillator sits exactly at start/end at the trip endpoints', () => {
  assert.equal(sample(0), -10, 'elapsed 0 is the trip start');
  assert.equal(sample(1000), 20, 'elapsed == durationMs is the far end of the one-way trip');
  assert.equal(sample(2000), -10, 'elapsed == one full period returns to start, no snap');
  assert.equal(sample(3000), 20, 'second one-way trip reaches the far end again');
  assert.equal(sample(4000), -10, 'second full period returns to start again');
});

test('ping-pong oscillator is linear and symmetric around the midpoint of each leg', () => {
  assert.equal(sample(500), 5, 'halfway through the outbound leg is the arithmetic midpoint');
  assert.equal(sample(1500), 5, 'halfway through the return leg is the same midpoint');
  assert.equal(sample(250), -2.5, 'quarter-way through the outbound leg');
  assert.equal(sample(1750), -2.5, 'three-quarter mark mirrors the quarter mark on the return leg');
});

test('ping-pong oscillator is continuous across every endpoint (no discontinuous jump)', () => {
  const periodMs = 2000;
  for (let periodStart = 0; periodStart <= periodMs * 3; periodStart += periodMs) {
    const justBefore = sample(periodStart + periodMs - 0.001);
    const atWrap = sample(periodStart + periodMs);
    const justAfter = sample(periodStart + periodMs + 0.001);
    assert.ok(Math.abs(atWrap - justBefore) < 0.01, 'value approaching the wrap must not jump');
    assert.ok(Math.abs(justAfter - atWrap) < 0.01, 'value just after the wrap must not jump');
  }
});

test('ping-pong oscillator repeats identically across many periods', () => {
  for (let period = 0; period < 50; period += 1) {
    const offset = period * 2000;
    assert.equal(sample(offset + 300), sample(300), `period ${period} must replay the same sample`);
  }
});

test('ping-pong oscillator treats a non-positive or non-finite duration as disabled (returns startValue)', () => {
  for (const durationMs of [0, -1, NaN, Infinity, -Infinity, undefined, null]) {
    assert.equal(
      sample(500, { durationMs }),
      -10,
      `durationMs=${durationMs} must degrade to the start value instead of NaN/throwing`,
    );
  }
});

test('ping-pong oscillator with equal start/end values produces no motion at any elapsed time', () => {
  for (const elapsedMs of [0, 1, 500, 999, 1000, 12345]) {
    assert.equal(sample(elapsedMs, { startValue: 7, endValue: 7 }), 7);
  }
});

test('ping-pong oscillator clamps negative elapsed time to the trip start', () => {
  assert.equal(sample(-500), sample(0));
  assert.equal(sample(-1), sample(0));
});

test('ping-pong oscillator tolerates non-finite start/end by falling back to 0', () => {
  assert.equal(samplePingPongOscillator({
    startValue: NaN,
    endValue: 10,
    durationMs: 1000,
    elapsedMs: 0,
  }), 0, 'non-finite startValue falls back to 0');
  assert.equal(samplePingPongOscillator({
    startValue: 5,
    endValue: NaN,
    durationMs: 1000,
    elapsedMs: 0,
  }), 5, 'non-finite endValue falls back to startValue (no motion)');
});

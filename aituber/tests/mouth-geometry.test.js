import test from 'node:test';
import assert from 'node:assert/strict';
import { createMouthGeometry } from '../src/mouth-geometry.js';

const part = {
  mouthRx: 42,
  mouthAnchorY: 34,
  mouthClosedDepth: 8,
  mouthOpenUpperDepth: 4,
  mouthOpenLowerDepth: 38,
};

test('neutral mouth expression preserves the legacy closed and open geometry', () => {
  const closed = createMouthGeometry(part, 0);
  assert.equal(closed.upperPath, 'M 8 34 Q 50 50 92 34');
  assert.equal(closed.lowerPath, closed.upperPath);
  assert.deepEqual(closed.expression, {
    curveScale: 1,
    widthScale: 1,
    effectiveWidthScale: 1,
  });

  const open = createMouthGeometry(part, 1);
  assert.equal(open.upperPath, 'M 8 34 Q 50 26 92 34');
  assert.equal(open.lowerPath, 'M 8 34 Q 50 110 92 34');
});

test('happy and miffed closed-mouth expressions change curve direction and width', () => {
  const happy = createMouthGeometry(part, 0, {
    curveScale: 1.65,
    widthScale: 1.12,
  });
  assert.equal(happy.upperPath, 'M 2.96 34 Q 50 60.4 97.04 34');

  const miffed = createMouthGeometry(part, 0, {
    curveScale: -1,
    widthScale: 0.88,
  });
  assert.equal(miffed.upperPath, 'M 13.04 34 Q 50 18 86.96 34');
});

test('emotion-specific mouth width fades out as lip sync opens and fully open geometry stays shared', () => {
  const happyHalf = createMouthGeometry(part, 0.5, {
    curveScale: 1.65,
    widthScale: 1.12,
  });
  assert.equal(happyHalf.expression.effectiveWidthScale, 1.06);

  const happyOpen = createMouthGeometry(part, 1, {
    curveScale: 1.65,
    widthScale: 1.12,
  });
  const miffedOpen = createMouthGeometry(part, 1, {
    curveScale: -1,
    widthScale: 0.88,
  });
  assert.equal(happyOpen.upperPath, miffedOpen.upperPath);
  assert.equal(happyOpen.lowerPath, miffedOpen.lowerPath);
  assert.equal(happyOpen.expression.effectiveWidthScale, 1);
  assert.equal(miffedOpen.expression.effectiveWidthScale, 1);
});

test('mouth expression inputs are bounded to renderer-safe ranges', () => {
  const high = createMouthGeometry(part, 0, {
    curveScale: 99,
    widthScale: 99,
  });
  assert.deepEqual(high.expression, {
    curveScale: 2,
    widthScale: 1.5,
    effectiveWidthScale: 1.5,
  });

  const low = createMouthGeometry(part, 0, {
    curveScale: -99,
    widthScale: 0,
  });
  assert.deepEqual(low.expression, {
    curveScale: -2,
    widthScale: 0.5,
    effectiveWidthScale: 0.5,
  });
});

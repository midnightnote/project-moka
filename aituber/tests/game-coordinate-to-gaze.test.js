import test from 'node:test';
import assert from 'node:assert/strict';
import { gamePointToGaze } from '../src/game-coordinate-to-gaze.js';

const RECT = Object.freeze({ left: 100, top: 50, width: 800, height: 600 });

test('game center maps to gaze 0/0', () => {
  assert.deepEqual(gamePointToGaze({ x: 500, y: 350 }, RECT), {
    gazeX: 0,
    gazeY: 0,
  });
});

test('game edges and corners map to the expected gaze directions', () => {
  const cases = [
    [{ x: 100, y: 50 }, { gazeX: -1, gazeY: -1 }],
    [{ x: 500, y: 50 }, { gazeX: 0, gazeY: -1 }],
    [{ x: 900, y: 50 }, { gazeX: 1, gazeY: -1 }],
    [{ x: 100, y: 350 }, { gazeX: -1, gazeY: 0 }],
    [{ x: 900, y: 350 }, { gazeX: 1, gazeY: 0 }],
    [{ x: 100, y: 650 }, { gazeX: -1, gazeY: 1 }],
    [{ x: 500, y: 650 }, { gazeX: 0, gazeY: 1 }],
    [{ x: 900, y: 650 }, { gazeX: 1, gazeY: 1 }],
  ];

  for (const [point, expected] of cases) {
    assert.deepEqual(gamePointToGaze(point, RECT), expected);
  }
});

test('offset rectangles normalize relative to the game area rather than the browser origin', () => {
  assert.deepEqual(
    gamePointToGaze(
      { x: 350, y: 250 },
      { left: 250, top: 150, width: 400, height: 200 },
    ),
    { gazeX: -0.5, gazeY: 0 },
  );
});

test('viewport resize preserves direction when the target keeps the same relative position', () => {
  const small = gamePointToGaze(
    { x: 300, y: 100 },
    { left: 100, top: 50, width: 400, height: 200 },
  );
  const large = gamePointToGaze(
    { x: 500, y: 150 },
    { left: 100, top: 50, width: 800, height: 400 },
  );

  assert.deepEqual(small, { gazeX: 0, gazeY: -0.5 });
  assert.deepEqual(large, small);
});

test('device-pixel targets can be normalized against a CSS-pixel game rectangle', () => {
  assert.deepEqual(
    gamePointToGaze(
      { x: 1000, y: 700 },
      RECT,
      { pointScale: 2 },
    ),
    { gazeX: 0, gazeY: 0 },
  );
});

test('points outside the game area are safely clamped to the gaze range', () => {
  assert.deepEqual(
    gamePointToGaze({ x: -1000, y: 9999 }, RECT),
    { gazeX: -1, gazeY: 1 },
  );
});

test('invalid geometry fails fast instead of producing NaN gaze state', () => {
  assert.throws(
    () => gamePointToGaze({ x: 1, y: 1 }, { left: 0, top: 0, width: 0, height: 10 }),
    /gameRect\.width must be greater than 0/,
  );
  assert.throws(
    () => gamePointToGaze({ x: 1, y: 1 }, RECT, { pointScale: 0 }),
    /pointScale must be greater than 0/,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ALPHA_VISIBLE_THRESHOLD,
  measureAlphaVisibleBounds,
  resolveImageLocalSize,
  resolveInnerEdgePivot,
} from '../src/image-alpha-visible-bounds.js';

class FakeCanvas {
  constructor(alphaAt) {
    this.width = 0;
    this.height = 0;
    this.alphaAt = alphaAt;
  }

  getContext() {
    return {
      clearRect() {},
      drawImage() {},
      getImageData: () => {
        const data = new Uint8ClampedArray(this.width * this.height * 4);
        for (let y = 0; y < this.height; y += 1) {
          for (let x = 0; x < this.width; x += 1) {
            data[((y * this.width) + x) * 4 + 3] = this.alphaAt(x, y);
          }
        }
        return { data };
      },
    };
  }
}

function documentWithAlpha(alphaAt) {
  return { createElement: (tag) => tag === 'canvas' ? new FakeCanvas(alphaAt) : null };
}

test('alpha-visible bounds ignore faint antialias pixels and keep opaque edge', () => {
  const doc = documentWithAlpha((x, y) => {
    if (x === 1 && y === 1) return DEFAULT_ALPHA_VISIBLE_THRESHOLD;
    if (x >= 2 && x <= 7 && y >= 1 && y <= 4) return 255;
    return 0;
  });
  const bounds = measureAlphaVisibleBounds(doc, {}, { width: 10, height: 6 }, { devicePixelRatio: 1 });
  assert.deepEqual(bounds, {
    left: 2,
    top: 1,
    right: 8,
    bottom: 5,
    width: 6,
    height: 4,
  });
});

test('ear pivots use the alpha-visible edge nearest the head', () => {
  const bounds = { left: 2, top: 1, right: 8, bottom: 5, width: 6, height: 4 };
  assert.deepEqual(resolveInnerEdgePivot('ear_l', bounds), { x: 8, y: 3, edge: 'right' });
  assert.deepEqual(resolveInnerEdgePivot('ear_r', bounds), { x: 2, y: 3, edge: 'left' });
});

test('local image size follows authored width and intrinsic aspect ratio', () => {
  assert.deepEqual(
    resolveImageLocalSize({ id: 'ear_l', width: 30 }, { naturalWidth: 100, naturalHeight: 60 }),
    { width: 30, height: 18 },
  );
});

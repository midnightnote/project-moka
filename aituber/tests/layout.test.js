import test from 'node:test';
import assert from 'node:assert/strict';
import { sortPartsParentFirst, validateSimplePngLayout } from '../src/layout.js';

const baseLayout = {
  schema: 'moup.aituber.simple-png-layout',
  version: 1,
  parts: [
    { id: 'head', parentId: 'head_root', renderType: 'image', asset: 'head.png' },
    { id: 'character_root', renderType: 'group' },
    { id: 'head_root', parentId: 'character_root', renderType: 'group' },
  ],
};

test('layout validation normalizes transform defaults', () => {
  const layout = validateSimplePngLayout(baseLayout);
  const head = layout.parts.find((part) => part.id === 'head');
  assert.deepEqual(head.scale, { x: 1, y: 1 });
  assert.equal(head.x, 0);
  assert.equal(head.rotation, 0);
});

test('parent-first sorting allows layout JSON to list children before parents', () => {
  const layout = validateSimplePngLayout(baseLayout);
  const ids = sortPartsParentFirst(layout.parts).map((part) => part.id);
  assert.deepEqual(ids, ['character_root', 'head_root', 'head']);
});

test('layout validation rejects parent cycles', () => {
  assert.throws(() => validateSimplePngLayout({
    schema: 'moup.aituber.simple-png-layout',
    version: 1,
    parts: [
      { id: 'a', parentId: 'b', renderType: 'group' },
      { id: 'b', parentId: 'a', renderType: 'group' },
    ],
  }), /cycle/);
});

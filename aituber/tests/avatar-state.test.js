import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATAR_EMOTIONS,
  DEFAULT_AVATAR_STATE,
  normalizeAvatarState,
  normalizeEmotion,
} from '../src/avatar-state.js';

test('normalizeAvatarState preserves renderer-independent state contract', () => {
  const state = normalizeAvatarState({
    speaking: 1,
    mouthOpen: 2,
    blink: -1,
    gazeX: 9,
    gazeY: -9,
    headX: 0.12,
    emotion: ' happy ',
  });

  assert.deepEqual(state, {
    ...DEFAULT_AVATAR_STATE,
    speaking: true,
    mouthOpen: 1,
    blink: 0,
    gazeX: 1,
    gazeY: -1,
    headX: 0.12,
    emotion: 'happy',
  });
});

test('normalizeAvatarState applies partial updates over previous state', () => {
  const previous = normalizeAvatarState({ mouthOpen: 0.4, headRotation: 8, emotion: 'curious' });
  const state = normalizeAvatarState({ speaking: true }, previous);
  assert.equal(state.mouthOpen, 0.4);
  assert.equal(state.headRotation, 8);
  assert.equal(state.speaking, true);
  assert.equal(state.emotion, 'curious');
});

test('emotion API exposes exactly the initial five high-level states', () => {
  assert.deepEqual(AVATAR_EMOTIONS, [
    'neutral',
    'happy',
    'surprised',
    'curious',
    'sad',
  ]);
});

test('unknown or invalid emotion safely falls back to neutral', () => {
  assert.equal(normalizeEmotion('angry'), 'neutral');
  assert.equal(normalizeEmotion(''), 'neutral');
  assert.equal(normalizeEmotion(null), 'neutral');

  const previous = normalizeAvatarState({ emotion: 'happy' });
  assert.equal(normalizeAvatarState({ emotion: 'not-a-preset' }, previous).emotion, 'neutral');
});

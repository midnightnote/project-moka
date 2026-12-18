export const AVATAR_EMOTIONS = Object.freeze([
  'neutral',
  'happy',
  'surprised',
  'curious',
  'sad',
]);

const AVATAR_EMOTION_SET = new Set(AVATAR_EMOTIONS);

export const DEFAULT_AVATAR_STATE = Object.freeze({
  speaking: false,
  mouthOpen: 0,
  blink: 0,
  gazeX: 0,
  gazeY: 0,
  headX: 0,
  headY: 0,
  headRotation: 0,
  bodyRotation: 0,
  emotion: 'neutral',
});

const UNIT_INTERVAL_KEYS = ['mouthOpen', 'blink'];
const SIGNED_UNIT_KEYS = ['gazeX', 'gazeY'];
const FINITE_NUMBER_KEYS = ['headX', 'headY', 'headRotation', 'bodyRotation'];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

export function normalizeEmotion(value) {
  if (typeof value !== 'string') return DEFAULT_AVATAR_STATE.emotion;
  const normalized = value.trim();
  return AVATAR_EMOTION_SET.has(normalized) ? normalized : DEFAULT_AVATAR_STATE.emotion;
}

export function normalizeAvatarState(patch = {}, previous = DEFAULT_AVATAR_STATE) {
  const next = { ...DEFAULT_AVATAR_STATE, ...previous, ...patch };

  next.speaking = Boolean(next.speaking);

  for (const key of UNIT_INTERVAL_KEYS) {
    next[key] = clamp(finiteNumber(next[key], previous[key] ?? DEFAULT_AVATAR_STATE[key]), 0, 1);
  }

  for (const key of SIGNED_UNIT_KEYS) {
    next[key] = clamp(finiteNumber(next[key], previous[key] ?? DEFAULT_AVATAR_STATE[key]), -1, 1);
  }

  for (const key of FINITE_NUMBER_KEYS) {
    next[key] = finiteNumber(next[key], previous[key] ?? DEFAULT_AVATAR_STATE[key]);
  }

  next.emotion = normalizeEmotion(next.emotion);

  return Object.freeze(next);
}

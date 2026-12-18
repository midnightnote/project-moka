import { ONE_SHOT_MOTION_DEFINITIONS, sampleOneShotWaveform } from '../src/motion/one-shot-motion.js';

export const MOTION_PREVIEW_DEFINITIONS = Object.freeze({
  clone: Object.freeze({
    label: '分身の術',
    description: '左右へ往復します。',
    defaultSpeed: 1,
    defaultWidth: 40,
    basePeriodMs: ONE_SHOT_MOTION_DEFINITIONS.clone.basePeriodMs,
  }),
  jump: Object.freeze({
    label: 'ジャンプ',
    description: '基準位置から上へ跳び、元の位置へ戻ります。',
    defaultSpeed: 1,
    defaultWidth: 34,
    basePeriodMs: ONE_SHOT_MOTION_DEFINITIONS.jump.basePeriodMs,
  }),
  shuttle: Object.freeze({
    label: '反復横跳び',
    description: '端まで移動したあと、上下左右へ飛ぶように往復します。',
    defaultSpeed: 1,
    defaultWidth: 52,
    basePeriodMs: 3600,
  }),
});

const SHUTTLE_POINTS = Object.freeze([
  Object.freeze({ x: 0, y: 0 }),
  Object.freeze({ x: 1, y: 0 }),
  Object.freeze({ x: 1, y: -0.55 }),
  Object.freeze({ x: 1, y: 0.55 }),
  Object.freeze({ x: 0, y: 0 }),
  Object.freeze({ x: -1, y: 0 }),
  Object.freeze({ x: -1, y: -0.55 }),
  Object.freeze({ x: -1, y: 0.55 }),
  Object.freeze({ x: 0, y: 0 }),
]);

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be a finite number`);
  return number;
}

function positive(value, label) {
  const number = finite(value, label);
  if (number <= 0) throw new RangeError(`${label} must be greater than 0`);
  return number;
}

function nonNegative(value, label) {
  const number = finite(value, label);
  if (number < 0) throw new RangeError(`${label} must be 0 or greater`);
  return number;
}

function stable(value) {
  if (!Number.isFinite(value) || Math.abs(value) < 0.000001) return 0;
  return Number(value.toFixed(6));
}

function smoothstep(value) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - (2 * t));
}

function lerp(from, to, amount) {
  return from + ((to - from) * amount);
}

function cycleProgress(elapsedMs, speed, periodMs) {
  const elapsed = Math.max(0, finite(elapsedMs, 'elapsedMs'));
  return ((elapsed * speed) / periodMs) % 1;
}

export function normalizeMotionPreviewConfig(type, config = {}) {
  const definition = MOTION_PREVIEW_DEFINITIONS[type];
  if (!definition) throw new RangeError(`Unknown motion preview type: ${type}`);
  return Object.freeze({
    speed: positive(config.speed ?? definition.defaultSpeed, `${type}.speed`),
    width: nonNegative(config.width ?? definition.defaultWidth, `${type}.width`),
  });
}

export function sampleMotionPreview(type, elapsedMs, config = {}) {
  const definition = MOTION_PREVIEW_DEFINITIONS[type];
  if (!definition) throw new RangeError(`Unknown motion preview type: ${type}`);
  const normalized = normalizeMotionPreviewConfig(type, config);
  const progress = cycleProgress(elapsedMs, normalized.speed, definition.basePeriodMs);
  const width = normalized.width;

  if (type === 'clone' || type === 'jump') {
    // Explicit endless loop preview; the waveform itself is shared with the finite one-shot
    // sampler used by Moka Desktop (aituber/src/motion/one-shot-motion.js).
    const pose = sampleOneShotWaveform(type, progress, width);
    return Object.freeze({ x: pose.x, y: pose.y, progress: stable(progress) });
  }

  const segmentCount = SHUTTLE_POINTS.length - 1;
  const segmentPosition = progress * segmentCount;
  const segmentIndex = Math.min(segmentCount - 1, Math.floor(segmentPosition));
  const localProgress = smoothstep(segmentPosition - segmentIndex);
  const from = SHUTTLE_POINTS[segmentIndex];
  const to = SHUTTLE_POINTS[segmentIndex + 1];
  return Object.freeze({
    x: stable(lerp(from.x, to.x, localProgress) * width),
    y: stable(lerp(from.y, to.y, localProgress) * width),
    progress: stable(progress),
  });
}

// Shared jump / clone (分身の術) waveform + finite one-shot sampler.
//
// Single source of truth for the jump/clone root-translation math. The aituber demo
// (aituber/demo/motion-preview-model.js, explicit loop preview AND finite one-shot preview),
// Moka Desktop renderer calls `sampleOneShotWaveform`, so the
// waveform is never duplicated. The waveform is unchanged from the original demo:
//   jump : y = -sin(p * PI) * width            (one up-and-back arc per cycle)
//   clone: x =  sin(p * 2PI) * width           (ONE full period per cycle: exactly one
//                                               positive peak (+width at p=0.25) and one
//                                               negative peak (-width at p=0.75), back to 0)
//
// The range, default and duration limits are mirrored in
// `one-shot-motion-contract.json`. The contract test checks that they stay in sync.
//
// Contract (`normalizeOneShotMotion`): a plain object with own keys only from
// {type, width, speed, cycles}; numbers must be real finite `number`s (no string/boolean
// coercion), cycles an integer. Unknown keys, inherited/prototype names, accessors and
// out-of-range values throw (TypeError/RangeError) — callers reject, they never clamp.
// Total duration (basePeriodMs * cycles / speed) must not exceed MAX_ONE_SHOT_DURATION_MS, so a
// tiny speed can never turn a "one-shot" into an effectively endless motion.

export const MAX_ONE_SHOT_DURATION_MS = 8000;
export const ONE_SHOT_MOTION_KEYS = Object.freeze(['type', 'width', 'speed', 'cycles']);

export const ONE_SHOT_MOTION_DEFINITIONS = Object.freeze({
  jump: Object.freeze({
    axis: 'y',
    xRange: Object.freeze([0, 0]),
    yRange: Object.freeze([-1, 0]),
    defaultWidth: 14,
    defaultSpeed: 3.5,
    basePeriodMs: 1400,
    maxWidth: 48,
    minSpeed: 0.25,
    maxSpeed: 20,
    maxCycles: 8,
  }),
  clone: Object.freeze({
    axis: 'x',
    xRange: Object.freeze([-1, 1]),
    yRange: Object.freeze([0, 0]),
    defaultWidth: 4,
    defaultSpeed: 18,
    basePeriodMs: 1800,
    maxWidth: 48,
    minSpeed: 0.25,
    maxSpeed: 20,
    maxCycles: 8,
  }),
});

// `shake` is only an alias preset name for `clone` (small/fast defaults are clone's defaults).
export const ONE_SHOT_MOTION_ALIASES = Object.freeze({ shake: 'clone' });
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

export function resolveOneShotMotionType(type) {
  if (typeof type !== 'string') throw new TypeError('motion type must be a string');
  const resolved = hasOwn(ONE_SHOT_MOTION_ALIASES, type) ? ONE_SHOT_MOTION_ALIASES[type] : type;
  if (!hasOwn(ONE_SHOT_MOTION_DEFINITIONS, resolved)) {
    throw new RangeError(`Unknown one-shot motion type: ${type}`);
  }
  return resolved;
}

function strictNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  return value;
}

function readOwn(config, key) {
  if (!hasOwn(config, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(config, key);
  if (!('value' in descriptor)) throw new TypeError(`motion.${key} must be a data property`);
  return descriptor.value;
}

function assertPlainConfig(config) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('motion must be a plain object');
  }
  const proto = Object.getPrototypeOf(config);
  if (proto !== Object.prototype && proto !== null) throw new TypeError('motion must be a plain object');
  for (const key of Reflect.ownKeys(config)) {
    if (typeof key !== 'string' || !ONE_SHOT_MOTION_KEYS.includes(key)) {
      throw new TypeError(`Unknown motion key: ${String(key)}`);
    }
  }
}

/**
 * Validate and fill in defaults for a one-shot jump/clone request. Returns a frozen
 * {type, width, speed, cycles} with the alias resolved. Throws on any contract violation.
 */
export function normalizeOneShotMotion(config) {
  assertPlainConfig(config);
  const type = resolveOneShotMotionType(readOwn(config, 'type'));
  const definition = ONE_SHOT_MOTION_DEFINITIONS[type];
  const rawWidth = readOwn(config, 'width');
  const rawSpeed = readOwn(config, 'speed');
  const rawCycles = readOwn(config, 'cycles');

  const width = rawWidth === undefined ? definition.defaultWidth : strictNumber(rawWidth, `${type}.width`);
  if (width < 0 || width > definition.maxWidth) {
    throw new RangeError(`${type}.width must be within 0..${definition.maxWidth}`);
  }
  const speed = rawSpeed === undefined ? definition.defaultSpeed : strictNumber(rawSpeed, `${type}.speed`);
  if (speed < definition.minSpeed || speed > definition.maxSpeed) {
    throw new RangeError(`${type}.speed must be within ${definition.minSpeed}..${definition.maxSpeed}`);
  }
  const cycles = rawCycles === undefined ? 1 : strictNumber(rawCycles, `${type}.cycles`);
  if (!Number.isInteger(cycles)) throw new TypeError(`${type}.cycles must be an integer`);
  if (cycles < 1 || cycles > definition.maxCycles) {
    throw new RangeError(`${type}.cycles must be within 1..${definition.maxCycles}`);
  }
  const durationMs = (definition.basePeriodMs * cycles) / speed;
  if (durationMs > MAX_ONE_SHOT_DURATION_MS) {
    throw new RangeError(`${type} duration ${Math.round(durationMs)}ms exceeds ${MAX_ONE_SHOT_DURATION_MS}ms; raise speed or lower cycles`);
  }
  return Object.freeze({ type, width, speed, cycles });
}

/** Validate the optional deterministic frame envelope, shared by Node and browser. */
export function validateRootMotionFrame(raw) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('frame.rootMotion must be an object');
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) throw new TypeError('frame.rootMotion must be a plain object');
  for (const key of Reflect.ownKeys(raw)) {
    if (key !== 'motion' && key !== 'elapsedMs') throw new TypeError('unknown frame.rootMotion key');
  }
  const elapsedMs = readOwn(raw, 'elapsedMs');
  if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0) {
    throw new RangeError('frame.rootMotion.elapsedMs must be a non-negative safe integer');
  }
  const config = readOwn(raw, 'motion');
  return Object.freeze({ motion: config === 'none' ? 'none' : normalizeOneShotMotion(config), elapsedMs });
}

/** Total wall-clock duration (ms) of a normalized one-shot motion. */
export function getOneShotMotionDurationMs(normalized) {
  const definition = ONE_SHOT_MOTION_DEFINITIONS[normalized.type];
  return (definition.basePeriodMs * normalized.cycles) / normalized.speed;
}

function stable(value) {
  if (!Number.isFinite(value) || Math.abs(value) < 0.000001) return 0;
  return Number(value.toFixed(6));
}

/**
 * The shared waveform. `cycleProgress` is the position inside one cycle in [0, 1).
 * Used by both the explicit-loop demo preview and the finite sampler below.
 */
export function sampleOneShotWaveform(type, cycleProgress, width) {
  const resolved = resolveOneShotMotionType(type);
  if (resolved === 'jump') {
    return { x: 0, y: stable(-Math.sin(cycleProgress * Math.PI) * width) };
  }
  if (resolved === 'clone') {
    return { x: stable(Math.sin(cycleProgress * Math.PI * 2) * width), y: 0 };
  }
  throw new RangeError(`Missing waveform for one-shot motion: ${resolved}`);
}

/**
 * Sample the root x/y offset (logical px) at `elapsedMs` since start. Deterministic in
 * `elapsedMs` only (no wall clock), so preview/final/seek/chunked rendering agree. Once the
 * finite duration has elapsed it returns {x:0, y:0, done:true} forever.
 */
export function sampleOneShotMotion(normalized, elapsedMs) {
  const definition = ONE_SHOT_MOTION_DEFINITIONS[normalized.type];
  const elapsed = Math.max(0, strictNumber(elapsedMs, 'elapsedMs'));
  const durationMs = getOneShotMotionDurationMs(normalized);
  if (elapsed >= durationMs) return Object.freeze({ x: 0, y: 0, progress: 1, done: true });
  const cycleProgress = ((elapsed * normalized.speed) / definition.basePeriodMs) % 1;
  const pose = sampleOneShotWaveform(normalized.type, cycleProgress, normalized.width);
  return Object.freeze({ x: pose.x, y: pose.y, progress: stable(elapsed / durationMs), done: false });
}

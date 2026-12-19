const PROFILE_SCHEMA = 'moup.aituber.mcp-character-motion-profile';
const PROFILE_VERSION = 1;
const ALLOWED_EMOTIONS = new Set(['neutral', 'happy', 'surprised', 'curious', 'sad']);
const MOTION_STATE_KEYS = ['headX', 'headY', 'headRotation', 'bodyRotation'];

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function stable(value) {
  if (!Number.isFinite(value) || Math.abs(value) < 0.000001) return 0;
  return Number(value.toFixed(6));
}

function normalizeKeyframe(raw, index, previousAt) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError(`keyframes[${index}] must be an object`);
  }
  const at = finite(raw.at, `keyframes[${index}].at`);
  if (at < 0 || at > 1 || at < previousAt) {
    throw new RangeError('motion keyframe at must be monotonic within 0..1');
  }
  const frame = { at };
  for (const key of MOTION_STATE_KEYS) frame[key] = finite(raw[key] ?? 0, `keyframes[${index}].${key}`);
  return Object.freeze(frame);
}

export function normalizeMcpCharacterMotionProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('profile must be an object');
  if (raw.schema !== PROFILE_SCHEMA || raw.version !== PROFILE_VERSION || raw.profileId !== 'default') {
    throw new RangeError('unsupported MCP character motion profile');
  }
  if (!raw.motions || typeof raw.motions !== 'object' || Array.isArray(raw.motions)) {
    throw new TypeError('profile.motions must be an object');
  }
  const motions = {};
  for (const [motionId, definition] of Object.entries(raw.motions)) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(motionId)) throw new RangeError('invalid motion id');
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      throw new TypeError(`${motionId} must be an object`);
    }
    if (typeof definition.label !== 'string' || !definition.label.trim()) throw new TypeError(`${motionId}.label is required`);
    if (typeof definition.description !== 'string') throw new TypeError(`${motionId}.description must be a string`);
    if (!ALLOWED_EMOTIONS.has(definition.emotion)) throw new RangeError(`${motionId}.emotion is unsupported`);
    const gazeX = clamp(finite(definition.gazeX, `${motionId}.gazeX`), -1, 1);
    const gazeY = clamp(finite(definition.gazeY, `${motionId}.gazeY`), -1, 1);
    if (!Array.isArray(definition.keyframes) || definition.keyframes.length < 2 || definition.keyframes.length > 16) {
      throw new RangeError(`${motionId}.keyframes must contain 2..16 frames`);
    }
    const keyframes = [];
    let previousAt = -1;
    for (let index = 0; index < definition.keyframes.length; index += 1) {
      const frame = normalizeKeyframe(definition.keyframes[index], index, previousAt);
      keyframes.push(frame);
      previousAt = frame.at;
    }
    if (keyframes[0].at !== 0 || keyframes[keyframes.length - 1].at !== 1) {
      throw new RangeError(`${motionId}.keyframes must start at 0 and end at 1`);
    }
    motions[motionId] = Object.freeze({
      label: definition.label.trim(),
      description: definition.description,
      emotion: definition.emotion,
      gazeX: stable(gazeX),
      gazeY: stable(gazeY),
      keyframes: Object.freeze(keyframes),
    });
  }
  return Object.freeze({
    schema: raw.schema,
    version: raw.version,
    profileId: raw.profileId,
    motions: Object.freeze(motions),
  });
}

function interpolateFrame(from, to, amount) {
  const result = {};
  for (const key of MOTION_STATE_KEYS) {
    result[key] = stable(from[key] + ((to[key] - from[key]) * amount));
  }
  return result;
}

export function sampleMcpCharacterMotion(profile, motionId, elapsedMs, durationMs, { intensity = 1 } = {}) {
  const definition = profile?.motions?.[motionId];
  if (!definition) throw new RangeError(`Unknown MCP character motion: ${motionId}`);
  const duration = finite(durationMs, 'durationMs');
  if (duration <= 0) throw new RangeError('durationMs must be greater than 0');
  const elapsed = Math.max(0, finite(elapsedMs, 'elapsedMs'));
  const strength = clamp(finite(intensity, 'intensity'), 0, 2);
  const progress = clamp(elapsed / duration, 0, 1);
  let from = definition.keyframes[0];
  let to = definition.keyframes[definition.keyframes.length - 1];
  for (let index = 1; index < definition.keyframes.length; index += 1) {
    if (progress <= definition.keyframes[index].at) {
      from = definition.keyframes[index - 1];
      to = definition.keyframes[index];
      break;
    }
  }
  const span = Math.max(0.000001, to.at - from.at);
  const amount = clamp((progress - from.at) / span, 0, 1);
  const interpolated = interpolateFrame(from, to, amount);
  for (const key of MOTION_STATE_KEYS) interpolated[key] = stable(interpolated[key] * strength);
  return Object.freeze({
    motionId,
    progress: stable(progress),
    emotion: definition.emotion,
    gazeX: definition.gazeX,
    gazeY: definition.gazeY,
    ...interpolated,
  });
}

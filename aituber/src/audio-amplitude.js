function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

export const DEFAULT_AMPLITUDE_OPTIONS = Object.freeze({
  noiseFloor: 0.015,
  speechPeak: 0.18,
});

/**
 * Apply a normalized audio-driven mouth value without taking ownership of the
 * speech lifecycle. `speaking` is controlled by the narration/transport layer
 * so quiet frames inside one utterance do not incorrectly end head motion.
 */
export function applyAudioMouthOpen(avatar, value) {
  if (!avatar || typeof avatar.setState !== 'function') {
    throw new TypeError('avatar must implement setState()');
  }
  const mouthOpen = Number(value);
  if (!Number.isFinite(mouthOpen)) {
    throw new RangeError('mouthOpen must be a finite number');
  }
  return avatar.setState({ mouthOpen: clamp01(mouthOpen) });
}

/**
 * Convert time-domain PCM samples (-1..1) into a renderer-independent 0..1
 * mouth openness value. RMS keeps the result stable across positive/negative
 * waveform phases while the noise floor avoids idle mouth jitter.
 */
export function normalizedAudioAmplitude(samples, options = {}) {
  if (!samples || typeof samples.length !== 'number' || samples.length === 0) return 0;

  const noiseFloor = Number(options.noiseFloor ?? DEFAULT_AMPLITUDE_OPTIONS.noiseFloor);
  const speechPeak = Number(options.speechPeak ?? DEFAULT_AMPLITUDE_OPTIONS.speechPeak);
  if (!Number.isFinite(noiseFloor) || noiseFloor < 0) {
    throw new RangeError('noiseFloor must be a finite number greater than or equal to 0');
  }
  if (!Number.isFinite(speechPeak) || speechPeak <= noiseFloor) {
    throw new RangeError('speechPeak must be a finite number greater than noiseFloor');
  }

  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Number(samples[index]);
    if (!Number.isFinite(sample)) continue;
    sumSquares += sample * sample;
  }

  const rms = Math.sqrt(sumSquares / samples.length);
  if (rms <= noiseFloor) return 0;
  return clamp01((rms - noiseFloor) / (speechPeak - noiseFloor));
}

export function smoothAudioAmplitude(previous, next, {
  attack = 0.65,
  release = 0.25,
} = {}) {
  const from = clamp01(Number.isFinite(previous) ? previous : 0);
  const to = clamp01(Number.isFinite(next) ? next : 0);
  const factor = to >= from ? attack : release;
  if (!Number.isFinite(factor) || factor < 0 || factor > 1) {
    throw new RangeError('attack/release must be finite numbers between 0 and 1');
  }
  return clamp01(from + ((to - from) * factor));
}
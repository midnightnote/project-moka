function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

export const DEFAULT_LIP_SYNC_TUNING = Object.freeze({
  sensitivity: 1.8,
  minOpen: 0.18,
  noiseFloor: 0.015,
  attack: 0.65,
  release: 0.25,
});

export function shapeLipSyncAmplitude(amplitude, {
  sensitivity = DEFAULT_LIP_SYNC_TUNING.sensitivity,
  minOpen = DEFAULT_LIP_SYNC_TUNING.minOpen,
} = {}) {
  const normalizedAmplitude = clamp01(Number.isFinite(amplitude) ? amplitude : 0);
  const gain = Number(sensitivity);
  const floor = Number(minOpen);

  if (!Number.isFinite(gain) || gain < 0) {
    throw new RangeError('sensitivity must be a finite number greater than or equal to 0');
  }
  if (!Number.isFinite(floor) || floor < 0 || floor > 1) {
    throw new RangeError('minOpen must be a finite number between 0 and 1');
  }
  if (normalizedAmplitude === 0) return 0;

  const boosted = clamp01(normalizedAmplitude * gain);
  return clamp01(floor + (boosted * (1 - floor)));
}

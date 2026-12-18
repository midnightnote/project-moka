/**
 * Pure, allocation-free ping-pong ("reciprocating") wave sampler shared by every
 * renderer layer that needs a self-driven start -> end -> start loop (left/right
 * ear, flower, tail, ...).
 *
 * The sampled value is always a function of an absolute elapsed-time input, never
 * of the previous sample. A clock can jump forward between calls and the output
 * still reflects the point in the loop for that elapsed time, with no accumulated state and no
 * drift. It is also why repeated calls with the same `elapsedMs` always return the
 * exact same number.
 *
 * The wave shape is a triangle wave: linear ramp from `startValue` to `endValue`
 * over `durationMs`, then linear ramp back, forever. This keeps the sampled value
 * itself perfectly continuous at every endpoint (no snap/teleport), which is the
 * caller-visible requirement; the triangle wave's velocity has a corner at each
 * endpoint, which is an accepted/expected trait of this wave shape.
 */

/**
 * @param {object} options
 * @param {number} options.startValue - value at phase 0 (and at the end of every
 *   return leg).
 * @param {number} options.endValue - value at phase 0.5 (the far end of the
 *   one-way trip).
 * @param {number} options.durationMs - one-way trip duration in milliseconds.
 *   Must be a positive finite number for motion to occur; any other value
 *   (including 0, negative, NaN, Infinity) disables motion and the sampler
 *   simply returns `startValue`, matching the "disabled" visual result rather
 *   than throwing, so stored tuning that predates this field can never crash a
 *   render pass.
 * @param {number} options.elapsedMs - absolute elapsed time, relative to this
 *   oscillator's own phase anchor (i.e. already time-shifted by the caller so
 *   that elapsedMs=0 means "this part's motion is starting/has just restarted").
 *   Negative values are clamped to 0.
 * @returns {number} the interpolated value at the given elapsed time.
 */
export function samplePingPongOscillator({
  startValue,
  endValue,
  durationMs,
  elapsedMs,
}) {
  const start = Number.isFinite(startValue) ? startValue : 0;
  const end = Number.isFinite(endValue) ? endValue : start;
  const duration = Number(durationMs);
  if (!Number.isFinite(duration) || duration <= 0) return start;
  if (start === end) return start;

  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const periodMs = duration * 2;
  const positionInPeriod = elapsed % periodMs;
  const progress = positionInPeriod <= duration
    ? positionInPeriod / duration
    : 2 - (positionInPeriod / duration);

  return start + ((end - start) * progress);
}

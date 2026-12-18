const GAZE_MIN = -1;
const GAZE_MAX = 1;

function clamp(value, min = GAZE_MIN, max = GAZE_MAX) {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  return number;
}

function positiveNumber(value, label) {
  const number = finiteNumber(value, label);
  if (number <= 0) {
    throw new RangeError(`${label} must be greater than 0`);
  }
  return number;
}

function rectOrigin(rect, primaryKey, fallbackKey) {
  const value = rect?.[primaryKey] ?? rect?.[fallbackKey] ?? 0;
  return finiteNumber(value, `gameRect.${primaryKey}`);
}

/**
 * Convert a browser/game target point into renderer-independent gaze values.
 *
 * `gameRect` is expressed in CSS pixels (for example, a DOMRect returned by
 * getBoundingClientRect()). `pointScale` is the number of source-coordinate
 * units per CSS pixel. Keep it at 1 for pointer/client coordinates; pass the
 * relevant device/screenshot scale when a Vision target uses device pixels.
 *
 * The game rectangle center maps to 0/0, its edges map to -1/1, and targets
 * outside the rectangle are clamped so callers can pass the result directly
 * to the Avatar gaze state.
 */
export function gamePointToGaze(
  point,
  gameRect,
  { pointScale = 1 } = {},
) {
  const sourceX = finiteNumber(point?.x, 'point.x');
  const sourceY = finiteNumber(point?.y, 'point.y');
  const scale = positiveNumber(pointScale, 'pointScale');

  const left = rectOrigin(gameRect, 'left', 'x');
  const top = rectOrigin(gameRect, 'top', 'y');
  const width = positiveNumber(gameRect?.width, 'gameRect.width');
  const height = positiveNumber(gameRect?.height, 'gameRect.height');

  const cssX = sourceX / scale;
  const cssY = sourceY / scale;
  const normalizedX = ((cssX - left) / width) * 2 - 1;
  const normalizedY = ((cssY - top) / height) * 2 - 1;

  return Object.freeze({
    gazeX: clamp(normalizedX),
    gazeY: clamp(normalizedY),
  });
}

import { SIMPLE_PNG_LAYOUT_VERSION, validateSimplePngLayout } from '../src/layout.js';

export const DEFAULT_DEMO_BLINK_TIMING = Object.freeze({
  minIntervalSec: 2,
  maxIntervalSec: 6,
  closeMs: 90,
  holdMs: 45,
  openMs: 110,
  doubleBlinkPercent: 8,
});

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be a finite number`);
  return number;
}

function range(value, label, min, max) {
  const number = finite(value, label);
  if (number < min || number > max) {
    throw new RangeError(`${label} must be between ${min} and ${max}`);
  }
  return number;
}

export function normalizeDemoBlinkTiming(input = {}) {
  const values = { ...DEFAULT_DEMO_BLINK_TIMING, ...input };
  const minIntervalSec = range(values.minIntervalSec, 'minIntervalSec', 0.5, 10);
  const maxIntervalSec = range(values.maxIntervalSec, 'maxIntervalSec', 0.5, 10);
  if (maxIntervalSec < minIntervalSec) {
    throw new RangeError('maxIntervalSec must be greater than or equal to minIntervalSec');
  }
  const closeMs = range(values.closeMs, 'closeMs', 0, 5000);
  const holdMs = range(values.holdMs, 'holdMs', 0, 5000);
  const openMs = range(values.openMs, 'openMs', 0, 5000);
  const doubleBlinkPercent = range(values.doubleBlinkPercent, 'doubleBlinkPercent', 0, 100);

  return Object.freeze({
    minIntervalSec,
    maxIntervalSec,
    closeMs,
    holdMs,
    openMs,
    doubleBlinkPercent,
    controllerTiming: Object.freeze({
      minIntervalMs: minIntervalSec * 1000,
      maxIntervalMs: maxIntervalSec * 1000,
      closeMs,
      holdMs,
      openMs,
      doubleBlinkProbability: doubleBlinkPercent / 100,
    }),
  });
}

export function normalizeStateForModelRemount(state) {
  if (state == null) return null;
  if (typeof state !== 'object') throw new TypeError('state must be an object');
  return { ...state, blink: 0 };
}

export function parseEditorModelJson(text) {
  const input = JSON.parse(String(text));
  if (!input || typeof input !== 'object') throw new TypeError('JSON root must be an object');
  if (input.rendererType !== 'simple-png') throw new Error(`unsupported rendererType: ${input.rendererType}`);
  if (input.schemaVersion !== SIMPLE_PNG_LAYOUT_VERSION) {
    throw new Error(`unsupported schemaVersion: ${input.schemaVersion}`);
  }
  const width = finite(input.width, 'width');
  const height = finite(input.height, 'height');
  if (width <= 0 || height <= 0) throw new RangeError('width and height must be positive');
  if (!input.layout) throw new Error('layout is required');
  const layout = validateSimplePngLayout(input.layout);
  return { rendererType: 'simple-png', schemaVersion: SIMPLE_PNG_LAYOUT_VERSION, width, height, layout };
}

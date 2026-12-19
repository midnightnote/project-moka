import { GazeSimplePngRenderer } from './GazeSimplePngRenderer.js';

const DEFAULT_BREATHING_PERIOD_MS = 3600;
const DEFAULT_BREATHING_SCALE_Y_AMPLITUDE = 0.005;
const DEFAULT_BREATHING_TRANSLATE_Y_AMPLITUDE_PX = 0.8;
const BREATHING_TARGET_PART_IDS = Object.freeze(['body_root', 'head_root']);

function positiveFinite(value, label) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive finite number`);
  }
  return value;
}

function nonNegativeFinite(value, label) {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative finite number`);
  }
  return value;
}

function stableNumber(value) {
  return Number(value.toFixed(6));
}

function findPart(root, partId) {
  if (!root) return null;
  if (root.dataset?.partId === partId) return root;
  for (const child of root.children ?? []) {
    const found = findPart(child, partId);
    if (found) return found;
  }
  return null;
}

/**
 * Adds a subtle idle breathing loop to the current Simple PNG renderer stack.
 *
 * Breathing uses the CSS individual `scale` / `translate` properties on the
 * body/head root groups, while authored pose, blink, and gaze transforms remain
 * owned by the existing renderer layers. Face descendants therefore inherit a
 * single head_root breathing transform instead of receiving duplicate per-part
 * transforms. Every frame is derived from elapsed time rather than the previous
 * frame, so scale/position error cannot accumulate over time.
 */
export class BreathingSimplePngRenderer extends GazeSimplePngRenderer {
  #periodMs;
  #scaleYAmplitude;
  #translateYAmplitude;
  #requestAnimationFrame;
  #cancelAnimationFrame;
  #breathingNodes = [];
  #autoStartBreathing;
  #frameHandle = null;
  #startedAt = null;
  #running = false;
  #generation = 0;

  constructor({
    autoStartBreathing = true,
    breathingPeriodMs = DEFAULT_BREATHING_PERIOD_MS,
    breathingScaleYAmplitude = DEFAULT_BREATHING_SCALE_Y_AMPLITUDE,
    breathingTranslateYAmplitude = DEFAULT_BREATHING_TRANSLATE_Y_AMPLITUDE_PX,
    requestAnimationFrameRef = typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : null,
    cancelAnimationFrameRef = typeof globalThis.cancelAnimationFrame === 'function'
      ? globalThis.cancelAnimationFrame.bind(globalThis)
      : null,
    ...rendererOptions
  } = {}) {
    super(rendererOptions);
    this.#autoStartBreathing = autoStartBreathing;
    this.#periodMs = positiveFinite(Number(breathingPeriodMs), 'breathingPeriodMs');
    this.#scaleYAmplitude = nonNegativeFinite(
      Number(breathingScaleYAmplitude),
      'breathingScaleYAmplitude',
    );
    this.#translateYAmplitude = nonNegativeFinite(
      Number(breathingTranslateYAmplitude),
      'breathingTranslateYAmplitude',
    );
    this.#requestAnimationFrame = typeof requestAnimationFrameRef === 'function'
      ? requestAnimationFrameRef
      : null;
    this.#cancelAnimationFrame = typeof cancelAnimationFrameRef === 'function'
      ? cancelAnimationFrameRef
      : null;
  }

  mount(options) {
    super.mount(options);
    const output = this.getOutputElement();
    this.#breathingNodes = BREATHING_TARGET_PART_IDS
      .map((partId) => findPart(output, partId))
      .filter(Boolean);
    if (this.#autoStartBreathing) this.startBreathing();
    return this;
  }

  getBreathingTuning() {
    return Object.freeze({
      periodMs: this.#periodMs,
      scaleYAmplitude: this.#scaleYAmplitude,
      translateYAmplitude: this.#translateYAmplitude,
    });
  }

  setBreathingTuning({
    periodMs = this.#periodMs,
    scaleYAmplitude = this.#scaleYAmplitude,
    translateYAmplitude = this.#translateYAmplitude,
  } = {}) {
    const nextPeriodMs = positiveFinite(Number(periodMs), 'breathingPeriodMs');
    const nextScaleYAmplitude = nonNegativeFinite(
      Number(scaleYAmplitude),
      'breathingScaleYAmplitude',
    );
    const nextTranslateYAmplitude = nonNegativeFinite(
      Number(translateYAmplitude),
      'breathingTranslateYAmplitude',
    );

    this.#periodMs = nextPeriodMs;
    this.#scaleYAmplitude = nextScaleYAmplitude;
    this.#translateYAmplitude = nextTranslateYAmplitude;

    // Restart the phase from the authored neutral pose so live tuning does not
    // introduce a visible discontinuity or retain the previous tuning's offset.
    this.#startedAt = null;
    this.#applyBreathingAmount(0);
    return this.getBreathingTuning();
  }

  startBreathing() {
    if (this.#running || this.#breathingNodes.length === 0 || !this.#requestAnimationFrame) {
      return false;
    }
    this.#running = true;
    this.#startedAt = null;
    const generation = ++this.#generation;
    this.#scheduleFrame(generation);
    return true;
  }

  stopBreathing({ reset = true } = {}) {
    const wasRunning = this.#running;
    this.#running = false;
    this.#startedAt = null;
    this.#generation += 1;

    if (this.#frameHandle != null && this.#cancelAnimationFrame) {
      this.#cancelAnimationFrame(this.#frameHandle);
    }
    this.#frameHandle = null;

    if (reset) this.#resetBreathingTransform();
    return wasRunning;
  }

  isBreathing() {
    return this.#running;
  }

  destroy() {
    // destroy() is the renderer lifecycle's unmount path. Stop first so stale
    // RAF callbacks cannot touch detached DOM or groups from a later mount.
    this.stopBreathing();
    this.#breathingNodes = [];
    super.destroy();
  }

  #scheduleFrame(generation) {
    this.#frameHandle = this.#requestAnimationFrame((timestamp) => {
      this.#onAnimationFrame(timestamp, generation);
    });
  }

  #onAnimationFrame(timestamp, generation) {
    if (!this.#running || generation !== this.#generation || this.#breathingNodes.length === 0) {
      return;
    }
    const time = Number.isFinite(timestamp) ? timestamp : 0;
    if (this.#startedAt == null) this.#startedAt = time;

    const elapsed = Math.max(0, time - this.#startedAt);
    const phase = (elapsed % this.#periodMs) / this.#periodMs;
    // 0 -> 1 -> 0: neutral at each cycle boundary, maximum inhale mid-cycle.
    const amount = (1 - Math.cos(phase * Math.PI * 2)) / 2;
    this.#applyBreathingAmount(amount);

    this.#scheduleFrame(generation);
  }

  #applyBreathingAmount(amount) {
    if (this.#breathingNodes.length === 0) return;
    const normalizedAmount = Math.min(1, Math.max(0, Number(amount) || 0));
    const scaleY = stableNumber(1 + (this.#scaleYAmplitude * normalizedAmount));
    const translateY = stableNumber(-this.#translateYAmplitude * normalizedAmount);
    const breathingAmount = String(stableNumber(normalizedAmount));

    for (const node of this.#breathingNodes) {
      node.style.scale = `1 ${scaleY}`;
      node.style.translate = `0 ${translateY}px`;
      node.dataset.breathingAmount = breathingAmount;
    }
  }

  #resetBreathingTransform() {
    for (const node of this.#breathingNodes) {
      node.style.scale = '';
      node.style.translate = '';
      delete node.dataset.breathingAmount;
    }
  }
}

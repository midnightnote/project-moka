const DEFAULT_TIMING = Object.freeze({
  minIntervalMs: 2000,
  maxIntervalMs: 6000,
  closeMs: 90,
  holdMs: 45,
  openMs: 110,
  doubleBlinkProbability: 0.08,
  doubleBlinkGapMs: 90,
});

function finiteNonNegative(value, label) {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative finite number`);
  }
  return value;
}

function probability(value, label) {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new TypeError(`${label} must be a finite number between 0 and 1`);
  }
  return value;
}

function normalizeTiming(patch, previous = DEFAULT_TIMING) {
  const next = { ...previous, ...patch };
  next.minIntervalMs = finiteNonNegative(next.minIntervalMs, 'minIntervalMs');
  next.maxIntervalMs = finiteNonNegative(next.maxIntervalMs, 'maxIntervalMs');
  next.closeMs = finiteNonNegative(next.closeMs, 'closeMs');
  next.holdMs = finiteNonNegative(next.holdMs, 'holdMs');
  next.openMs = finiteNonNegative(next.openMs, 'openMs');
  next.doubleBlinkGapMs = finiteNonNegative(next.doubleBlinkGapMs, 'doubleBlinkGapMs');
  next.doubleBlinkProbability = probability(next.doubleBlinkProbability, 'doubleBlinkProbability');
  if (next.maxIntervalMs < next.minIntervalMs) {
    throw new RangeError('maxIntervalMs must be greater than or equal to minIntervalMs');
  }
  return Object.freeze(next);
}

function normalizeRandom(value) {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

export class IdleBlinkController {
  #avatar;
  #setTimeout;
  #clearTimeout;
  #random;
  #timer = null;
  #running = false;
  #cycleActive = false;
  #destroyed = false;
  #timing;

  constructor({
    avatar,
    timing = {},
    randomFn = Math.random,
    setTimeoutFn = (callback, delay) => globalThis.setTimeout(callback, delay),
    clearTimeoutFn = (handle) => globalThis.clearTimeout(handle),
  } = {}) {
    if (!avatar || typeof avatar.setState !== 'function') {
      throw new TypeError('IdleBlinkController requires an avatar with setState()');
    }
    if (typeof randomFn !== 'function') throw new TypeError('randomFn must be a function');
    if (typeof setTimeoutFn !== 'function') throw new TypeError('setTimeoutFn must be a function');
    if (typeof clearTimeoutFn !== 'function') throw new TypeError('clearTimeoutFn must be a function');

    this.#avatar = avatar;
    this.#random = randomFn;
    this.#setTimeout = setTimeoutFn;
    this.#clearTimeout = clearTimeoutFn;
    this.#timing = normalizeTiming(timing);
  }

  configure(patch = {}) {
    this.#assertAlive();
    this.#timing = normalizeTiming(patch, this.#timing);
    return this.getTiming();
  }

  getTiming() {
    return this.#timing;
  }

  isRunning() {
    return this.#running;
  }

  start() {
    this.#assertAlive();
    if (this.#running) return this;
    this.#running = true;
    if (!this.#cycleActive) this.#scheduleNext();
    return this;
  }

  stop({ reset = true } = {}) {
    if (this.#destroyed) return this;
    this.#running = false;
    this.#cycleActive = false;
    this.#clearTimer();
    if (reset) this.#avatar.setState({ blink: 0 });
    return this;
  }

  blinkOnce() {
    this.#assertAlive();
    this.#clearTimer();
    this.#runBlinkCycle({ allowDouble: false });
    return this;
  }

  destroy() {
    if (this.#destroyed) return;
    this.stop();
    this.#destroyed = true;
  }

  #assertAlive() {
    if (this.#destroyed) throw new Error('IdleBlinkController is destroyed');
  }

  #clearTimer() {
    if (this.#timer == null) return;
    this.#clearTimeout(this.#timer);
    this.#timer = null;
  }

  #schedule(delay, callback) {
    this.#clearTimer();
    this.#timer = this.#setTimeout(() => {
      this.#timer = null;
      callback();
    }, delay);
  }

  #scheduleNext() {
    if (!this.#running || this.#cycleActive) return;
    const { minIntervalMs, maxIntervalMs } = this.#timing;
    const ratio = normalizeRandom(this.#random());
    const delay = minIntervalMs + ((maxIntervalMs - minIntervalMs) * ratio);
    this.#schedule(delay, () => {
      if (!this.#running) return;
      this.#runBlinkCycle({ allowDouble: true });
    });
  }

  #runBlinkCycle({ allowDouble }) {
    this.#cycleActive = true;
    const timing = this.#timing;
    const shouldDoubleBlink = allowDouble
      && normalizeRandom(this.#random()) < timing.doubleBlinkProbability;

    this.#avatar.setState({ blink: 1 });
    this.#schedule(timing.closeMs + timing.holdMs, () => {
      this.#avatar.setState({ blink: 0 });
      const afterOpenDelay = timing.openMs + (shouldDoubleBlink ? timing.doubleBlinkGapMs : 0);
      this.#schedule(afterOpenDelay, () => {
        if (shouldDoubleBlink) {
          this.#runBlinkCycle({ allowDouble: false });
          return;
        }
        this.#cycleActive = false;
        if (this.#running) this.#scheduleNext();
      });
    });
  }
}

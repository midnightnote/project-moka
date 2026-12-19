import { BreathingSimplePngRenderer } from './BreathingSimplePngRenderer.js';

const DEFAULT_IDLE_ENABLED = true;
const DEFAULT_IDLE_X_AMPLITUDE = 0.0012;
const DEFAULT_IDLE_Y_AMPLITUDE = 0.001;
const DEFAULT_IDLE_ROTATION_AMPLITUDE_DEG = 0.4;
const DEFAULT_IDLE_PERIOD_SCALE = 1;
const DEFAULT_SPEAKING_X_AMPLITUDE = 0;
const DEFAULT_SPEAKING_Y_AMPLITUDE = 0;
const DEFAULT_SPEAKING_ROTATION_AMPLITUDE_DEG = 0;
const DEFAULT_SPEAKING_PERIOD_SCALE = 1;
const DEFAULT_ATTACK_MS = 420;
const DEFAULT_RELEASE_MS = 520;
const NEUTRAL_MOTION_TRANSFORM = 'translate(0px, 0px) rotate(0deg)';

const DEFAULT_HEAD_MOTION_TUNING = Object.freeze({
  idleEnabled: DEFAULT_IDLE_ENABLED,
  idleXAmplitude: DEFAULT_IDLE_X_AMPLITUDE,
  idleYAmplitude: DEFAULT_IDLE_Y_AMPLITUDE,
  idleRotationAmplitude: DEFAULT_IDLE_ROTATION_AMPLITUDE_DEG,
  idlePeriodScale: DEFAULT_IDLE_PERIOD_SCALE,
  speakingXAmplitude: DEFAULT_SPEAKING_X_AMPLITUDE,
  speakingYAmplitude: DEFAULT_SPEAKING_Y_AMPLITUDE,
  speakingRotationAmplitude: DEFAULT_SPEAKING_ROTATION_AMPLITUDE_DEG,
  speakingPeriodScale: DEFAULT_SPEAKING_PERIOD_SCALE,
  speakingAttackMs: DEFAULT_ATTACK_MS,
  speakingReleaseMs: DEFAULT_RELEASE_MS,
});

const IDLE_X_WAVES = Object.freeze([
  Object.freeze({ periodMs: 6500, weight: 0.57, phase: 0.6 }),
  Object.freeze({ periodMs: 11200, weight: 0.43, phase: 2.8 }),
]);
const IDLE_Y_WAVES = Object.freeze([
  Object.freeze({ periodMs: 7600, weight: 0.61, phase: 1.9 }),
  Object.freeze({ periodMs: 13100, weight: 0.39, phase: 4.5 }),
]);
const IDLE_ROTATION_WAVES = Object.freeze([
  Object.freeze({ periodMs: 9000, weight: 0.56, phase: 0.4 }),
  Object.freeze({ periodMs: 15700, weight: 0.44, phase: 3.3 }),
]);

const SPEAKING_X_WAVES = Object.freeze([
  Object.freeze({ periodMs: 2600, weight: 0.62, phase: 0.2 }),
  Object.freeze({ periodMs: 4700, weight: 0.38, phase: 2.1 }),
]);
const SPEAKING_Y_WAVES = Object.freeze([
  Object.freeze({ periodMs: 3100, weight: 0.65, phase: 1.4 }),
  Object.freeze({ periodMs: 5300, weight: 0.35, phase: 4.0 }),
]);
const SPEAKING_ROTATION_WAVES = Object.freeze([
  Object.freeze({ periodMs: 3700, weight: 0.58, phase: 0.8 }),
  Object.freeze({ periodMs: 6100, weight: 0.42, phase: 2.7 }),
]);

function nonNegativeFinite(value, label) {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative finite number`);
  }
  return value;
}

function positiveFinite(value, label) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive finite number`);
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

function approach(current, target, delta) {
  if (current < target) return Math.min(target, current + delta);
  if (current > target) return Math.max(target, current - delta);
  return current;
}

function mixedWave(elapsedMs, waves, periodScale = 1) {
  let weighted = 0;
  let totalWeight = 0;
  for (const wave of waves) {
    const scaledPeriodMs = wave.periodMs * periodScale;
    const phase = (elapsedMs / scaledPeriodMs) * Math.PI * 2 + wave.phase;
    weighted += Math.sin(phase) * wave.weight;
    totalWeight += Math.abs(wave.weight);
  }
  return totalWeight > 0 ? weighted / totalWeight : 0;
}

function configureMotionLayerSize(node, headPart, modelSize) {
  node.style.boxSizing = 'content-box';
  node.style.transformBox = 'content-box';
  if (headPart?.width == null) {
    node.style.width = '0px';
    node.style.paddingRight = `${modelSize.width}px`;
  } else {
    node.style.width = `${headPart.width}px`;
  }
  if (headPart?.height == null) {
    node.style.height = '0px';
    node.style.paddingBottom = `${modelSize.height}px`;
  } else {
    node.style.height = `${headPart.height}px`;
  }
}

/**
 * Adds subtle continuous idle head motion plus speaking-only additive motion.
 *
 * Composition rule:
 * - authored layout + explicit headX/headY/headRotation stay on `head_root`'s
 *   ordinary `transform`, owned by SimplePngRenderer;
 * - breathing stays on `head_root`'s CSS individual `translate` / `scale`;
 * - idle + speaking head motion are summed on one dedicated child wrapper;
 * - blink, gaze, and mouth nodes remain below that wrapper and keep their own
 *   transforms/geometry; emotion remains state metadata on the renderer root.
 *
 * Keeping rotation on an inner layer is intentional. A CSS individual `rotate`
 * on `head_root` would also rotate the authored/runtime translation stored in
 * `head_root.style.transform`, making an explicit pose orbit while moving.
 *
 * Idle and speaking offsets are always derived from elapsed time, never from
 * the previous frame, so long-running sessions cannot accumulate position or
 * rotation drift. Speaking changes only an attack/release envelope; the idle
 * layer continues through speaking transitions instead of switching the whole
 * head animation on and off.
 */
export class SpeakingHeadMotionSimplePngRenderer extends BreathingSimplePngRenderer {
  #idleEnabled;
  #headMotionEnabled = true;
  #idleXAmplitude;
  #idleYAmplitude;
  #idleRotationAmplitude;
  #idlePeriodScale;
  #speakingXAmplitude;
  #speakingYAmplitude;
  #speakingRotationAmplitude;
  #speakingPeriodScale;
  #attackMs;
  #releaseMs;
  #document;
  #requestAnimationFrame;
  #cancelAnimationFrame;
  #headNode = null;
  #motionNode = null;
  #modelSize = null;
  #speaking = false;
  #speakingIntensity = 0;
  #startedAt = null;
  #lastFrameAt = null;
  #frameHandle = null;
  #running = false;
  #generation = 0;

  constructor({
    idleHeadMotionEnabled = DEFAULT_IDLE_ENABLED,
    idleHeadXAmplitude = DEFAULT_IDLE_X_AMPLITUDE,
    idleHeadYAmplitude = DEFAULT_IDLE_Y_AMPLITUDE,
    idleHeadRotationAmplitude = DEFAULT_IDLE_ROTATION_AMPLITUDE_DEG,
    idleHeadPeriodScale = DEFAULT_IDLE_PERIOD_SCALE,
    speakingHeadXAmplitude = DEFAULT_SPEAKING_X_AMPLITUDE,
    speakingHeadYAmplitude = DEFAULT_SPEAKING_Y_AMPLITUDE,
    speakingHeadRotationAmplitude = DEFAULT_SPEAKING_ROTATION_AMPLITUDE_DEG,
    speakingHeadPeriodScale = DEFAULT_SPEAKING_PERIOD_SCALE,
    speakingHeadAttackMs = DEFAULT_ATTACK_MS,
    speakingHeadReleaseMs = DEFAULT_RELEASE_MS,
    documentRef = typeof globalThis.document !== 'undefined' ? globalThis.document : null,
    requestAnimationFrameRef = typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : null,
    cancelAnimationFrameRef = typeof globalThis.cancelAnimationFrame === 'function'
      ? globalThis.cancelAnimationFrame.bind(globalThis)
      : null,
    ...rendererOptions
  } = {}) {
    super({
      documentRef,
      requestAnimationFrameRef,
      cancelAnimationFrameRef,
      ...rendererOptions,
    });
    this.#idleEnabled = Boolean(idleHeadMotionEnabled);
    this.#idleXAmplitude = nonNegativeFinite(Number(idleHeadXAmplitude), 'idleHeadXAmplitude');
    this.#idleYAmplitude = nonNegativeFinite(Number(idleHeadYAmplitude), 'idleHeadYAmplitude');
    this.#idleRotationAmplitude = nonNegativeFinite(
      Number(idleHeadRotationAmplitude),
      'idleHeadRotationAmplitude',
    );
    this.#idlePeriodScale = positiveFinite(Number(idleHeadPeriodScale), 'idleHeadPeriodScale');
    this.#speakingXAmplitude = nonNegativeFinite(
      Number(speakingHeadXAmplitude),
      'speakingHeadXAmplitude',
    );
    this.#speakingYAmplitude = nonNegativeFinite(
      Number(speakingHeadYAmplitude),
      'speakingHeadYAmplitude',
    );
    this.#speakingRotationAmplitude = nonNegativeFinite(
      Number(speakingHeadRotationAmplitude),
      'speakingHeadRotationAmplitude',
    );
    this.#speakingPeriodScale = positiveFinite(
      Number(speakingHeadPeriodScale),
      'speakingHeadPeriodScale',
    );
    this.#attackMs = positiveFinite(Number(speakingHeadAttackMs), 'speakingHeadAttackMs');
    this.#releaseMs = positiveFinite(Number(speakingHeadReleaseMs), 'speakingHeadReleaseMs');
    this.#document = documentRef;
    this.#requestAnimationFrame = typeof requestAnimationFrameRef === 'function'
      ? requestAnimationFrameRef
      : null;
    this.#cancelAnimationFrame = typeof cancelAnimationFrameRef === 'function'
      ? cancelAnimationFrameRef
      : null;
  }

  mount(options) {
    super.mount(options);
    const width = Number(options?.model?.width);
    const height = Number(options?.model?.height);
    this.#modelSize = {
      width: positiveFinite(width, 'model.width'),
      height: positiveFinite(height, 'model.height'),
    };
    this.#headNode = findPart(this.getOutputElement(), 'head_root');
    this.#motionNode = this.#createMotionLayer(options?.model);
    this.#resetHeadMotionTransform();
    if (this.#idleEnabled) this.#startMotion();
    return this;
  }

  applyState(state) {
    super.applyState(state);
    this.#speaking = Boolean(state?.speaking);
    if (this.#idleEnabled || this.#speaking || this.#speakingIntensity > 0) {
      this.#startMotion();
    } else if (!this.#running) {
      this.#resetHeadMotionTransform();
    }
  }

  setHeadMotionEnabled(enabled) {
    if (enabled === this.#headMotionEnabled) return;
    this.#headMotionEnabled = enabled;
    if (!enabled) this.#stopMotion({ reset: true, preserveSpeakingState: true });
    else if (this.#idleEnabled || this.#speaking) this.#startMotion();
  }

  getHeadMotionTuning() {
    return Object.freeze({
      idleEnabled: this.#idleEnabled,
      idleXAmplitude: this.#idleXAmplitude,
      idleYAmplitude: this.#idleYAmplitude,
      idleRotationAmplitude: this.#idleRotationAmplitude,
      idlePeriodScale: this.#idlePeriodScale,
      speakingXAmplitude: this.#speakingXAmplitude,
      speakingYAmplitude: this.#speakingYAmplitude,
      speakingRotationAmplitude: this.#speakingRotationAmplitude,
      speakingPeriodScale: this.#speakingPeriodScale,
      speakingAttackMs: this.#attackMs,
      speakingReleaseMs: this.#releaseMs,
    });
  }

  setHeadMotionTuning({
    idleEnabled = this.#idleEnabled,
    idleXAmplitude = this.#idleXAmplitude,
    idleYAmplitude = this.#idleYAmplitude,
    idleRotationAmplitude = this.#idleRotationAmplitude,
    idlePeriodScale = this.#idlePeriodScale,
    speakingXAmplitude = this.#speakingXAmplitude,
    speakingYAmplitude = this.#speakingYAmplitude,
    speakingRotationAmplitude = this.#speakingRotationAmplitude,
    speakingPeriodScale = this.#speakingPeriodScale,
    speakingAttackMs = this.#attackMs,
    speakingReleaseMs = this.#releaseMs,
  } = {}) {
    const nextTuning = {
      idleEnabled: Boolean(idleEnabled),
      idleXAmplitude: nonNegativeFinite(Number(idleXAmplitude), 'idleHeadXAmplitude'),
      idleYAmplitude: nonNegativeFinite(Number(idleYAmplitude), 'idleHeadYAmplitude'),
      idleRotationAmplitude: nonNegativeFinite(
        Number(idleRotationAmplitude),
        'idleHeadRotationAmplitude',
      ),
      idlePeriodScale: positiveFinite(Number(idlePeriodScale), 'idleHeadPeriodScale'),
      speakingXAmplitude: nonNegativeFinite(
        Number(speakingXAmplitude),
        'speakingHeadXAmplitude',
      ),
      speakingYAmplitude: nonNegativeFinite(
        Number(speakingYAmplitude),
        'speakingHeadYAmplitude',
      ),
      speakingRotationAmplitude: nonNegativeFinite(
        Number(speakingRotationAmplitude),
        'speakingHeadRotationAmplitude',
      ),
      speakingPeriodScale: positiveFinite(
        Number(speakingPeriodScale),
        'speakingHeadPeriodScale',
      ),
      speakingAttackMs: positiveFinite(Number(speakingAttackMs), 'speakingHeadAttackMs'),
      speakingReleaseMs: positiveFinite(Number(speakingReleaseMs), 'speakingHeadReleaseMs'),
    };

    this.#idleEnabled = nextTuning.idleEnabled;
    this.#idleXAmplitude = nextTuning.idleXAmplitude;
    this.#idleYAmplitude = nextTuning.idleYAmplitude;
    this.#idleRotationAmplitude = nextTuning.idleRotationAmplitude;
    this.#idlePeriodScale = nextTuning.idlePeriodScale;
    this.#speakingXAmplitude = nextTuning.speakingXAmplitude;
    this.#speakingYAmplitude = nextTuning.speakingYAmplitude;
    this.#speakingRotationAmplitude = nextTuning.speakingRotationAmplitude;
    this.#speakingPeriodScale = nextTuning.speakingPeriodScale;
    this.#attackMs = nextTuning.speakingAttackMs;
    this.#releaseMs = nextTuning.speakingReleaseMs;

    if (this.#idleEnabled || this.#speaking || this.#speakingIntensity > 0) {
      this.#startMotion();
    } else {
      this.#stopMotion({ reset: true, preserveSpeakingState: true });
    }
    return this.getHeadMotionTuning();
  }

  resetHeadMotionTuning() {
    return this.setHeadMotionTuning(DEFAULT_HEAD_MOTION_TUNING);
  }

  getSpeakingHeadMotionTuning() {
    return Object.freeze({
      xAmplitude: this.#speakingXAmplitude,
      yAmplitude: this.#speakingYAmplitude,
      rotationAmplitude: this.#speakingRotationAmplitude,
      periodScale: this.#speakingPeriodScale,
      attackMs: this.#attackMs,
      releaseMs: this.#releaseMs,
    });
  }

  isSpeakingHeadMotionRunning() {
    return this.#running && (this.#speaking || this.#speakingIntensity > 0);
  }

  isHeadMotionRunning() {
    return this.#running;
  }

  destroy() {
    this.#stopMotion({ reset: true });
    this.#motionNode = null;
    this.#headNode = null;
    this.#modelSize = null;
    super.destroy();
  }

  #createMotionLayer(model) {
    if (!this.#headNode || !this.#document || !this.#modelSize) return null;
    const node = this.#document.createElement('div');
    const headPart = model?.layout?.parts?.find((part) => part.id === 'head_root') ?? null;
    node.dataset.speakingHeadMotionRoot = 'true';
    node.dataset.headMotionRoot = 'true';
    node.style.position = 'absolute';
    node.style.left = '0';
    node.style.top = '0';
    node.style.transformOrigin = headPart?.transformOrigin ?? '50% 50%';
    node.style.overflow = 'visible';
    node.style.transform = NEUTRAL_MOTION_TRANSFORM;
    configureMotionLayerSize(node, headPart, this.#modelSize);

    const existingChildren = [...(this.#headNode.children ?? [])];
    for (const child of existingChildren) {
      this.#headNode.removeChild(child);
      node.appendChild(child);
    }
    this.#headNode.appendChild(node);
    return node;
  }

  #startMotion() {
    if (!this.#headMotionEnabled || this.#running || !this.#motionNode || !this.#requestAnimationFrame) return false;
    this.#running = true;
    this.#startedAt = null;
    this.#lastFrameAt = null;
    const generation = ++this.#generation;
    this.#scheduleFrame(generation);
    return true;
  }

  #stopMotion({ reset = false, preserveSpeakingState = false } = {}) {
    const wasRunning = this.#running;
    this.#running = false;
    if (!preserveSpeakingState) this.#speaking = false;
    this.#startedAt = null;
    this.#lastFrameAt = null;
    this.#speakingIntensity = 0;
    this.#generation += 1;

    if (this.#frameHandle != null && this.#cancelAnimationFrame) {
      this.#cancelAnimationFrame(this.#frameHandle);
    }
    this.#frameHandle = null;
    if (reset) this.#resetHeadMotionTransform();
    return wasRunning;
  }

  #scheduleFrame(generation) {
    this.#frameHandle = this.#requestAnimationFrame((timestamp) => {
      this.#onAnimationFrame(timestamp, generation);
    });
  }

  #onAnimationFrame(timestamp, generation) {
    if (!this.#running || generation !== this.#generation || !this.#motionNode || !this.#modelSize) {
      return;
    }

    const time = Number.isFinite(timestamp) ? timestamp : 0;
    if (this.#startedAt == null) this.#startedAt = time;
    if (this.#lastFrameAt == null) this.#lastFrameAt = time;
    const deltaMs = Math.max(0, time - this.#lastFrameAt);
    this.#lastFrameAt = time;

    const target = this.#speaking ? 1 : 0;
    const rampMs = this.#speaking ? this.#attackMs : this.#releaseMs;
    this.#speakingIntensity = approach(
      this.#speakingIntensity,
      target,
      deltaMs / rampMs,
    );

    if (!this.#idleEnabled && !this.#speaking && this.#speakingIntensity <= 0) {
      this.#running = false;
      this.#frameHandle = null;
      this.#startedAt = null;
      this.#lastFrameAt = null;
      this.#speakingIntensity = 0;
      this.#resetHeadMotionTransform();
      return;
    }

    const elapsed = Math.max(0, time - this.#startedAt);
    const idleX = this.#idleEnabled
      ? mixedWave(elapsed, IDLE_X_WAVES, this.#idlePeriodScale)
        * this.#idleXAmplitude * this.#modelSize.width
      : 0;
    const idleY = this.#idleEnabled
      ? mixedWave(elapsed, IDLE_Y_WAVES, this.#idlePeriodScale)
        * this.#idleYAmplitude * this.#modelSize.height
      : 0;
    const idleRotation = this.#idleEnabled
      ? mixedWave(elapsed, IDLE_ROTATION_WAVES, this.#idlePeriodScale)
        * this.#idleRotationAmplitude
      : 0;

    const speakingX = mixedWave(elapsed, SPEAKING_X_WAVES, this.#speakingPeriodScale)
      * this.#speakingXAmplitude * this.#modelSize.width * this.#speakingIntensity;
    const speakingY = mixedWave(elapsed, SPEAKING_Y_WAVES, this.#speakingPeriodScale)
      * this.#speakingYAmplitude * this.#modelSize.height * this.#speakingIntensity;
    const speakingRotation = mixedWave(
      elapsed,
      SPEAKING_ROTATION_WAVES,
      this.#speakingPeriodScale,
    ) * this.#speakingRotationAmplitude * this.#speakingIntensity;

    this.#applyHeadMotionTransform({
      x: idleX + speakingX,
      y: idleY + speakingY,
      rotation: idleRotation + speakingRotation,
    });
    this.#scheduleFrame(generation);
  }

  #applyHeadMotionTransform({ x, y, rotation }) {
    if (!this.#motionNode) return;
    this.#motionNode.style.transform = `translate(${stableNumber(x)}px, ${stableNumber(y)}px) rotate(${stableNumber(rotation)}deg)`;
    if (this.#idleEnabled) this.#motionNode.dataset.idleHeadMotion = 'true';
    else delete this.#motionNode.dataset.idleHeadMotion;

    if (this.#speaking || this.#speakingIntensity > 0) {
      this.#motionNode.dataset.speakingHeadMotion = String(stableNumber(this.#speakingIntensity));
    } else {
      delete this.#motionNode.dataset.speakingHeadMotion;
    }
  }

  #resetHeadMotionTransform() {
    if (!this.#motionNode) return;
    this.#motionNode.style.transform = NEUTRAL_MOTION_TRANSFORM;
    delete this.#motionNode.dataset.idleHeadMotion;
    delete this.#motionNode.dataset.speakingHeadMotion;
  }
}
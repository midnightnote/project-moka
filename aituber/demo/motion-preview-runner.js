import { MOTION_PREVIEW_DEFINITIONS, sampleMotionPreview } from './motion-preview-model.js';
import { normalizeOneShotMotion, sampleOneShotMotion } from '../src/motion/one-shot-motion.js';

const FOLLOW_THROUGH_FACTOR = 0.18;
const BODY_ROTATION_X_DEG = 2;
const BODY_ROTATION_Y_DEG = 0.8;

function supportsMotionPreview(value) {
  return value
    && typeof value.applyState === 'function'
    && typeof value.getOutputElement === 'function';
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function stable(value) {
  if (!Number.isFinite(value) || Math.abs(value) < 0.000001) return 0;
  return Number(value.toFixed(6));
}

function previewState(baseState, pose, model, width) {
  const modelWidth = Number(model?.width) || 340;
  const modelHeight = Number(model?.height) || 420;
  const normalizedWidth = Math.max(1, Number(width) || 0);
  const xRatio = clamp(pose.x / normalizedWidth, -1, 1);
  const yRatio = clamp(pose.y / normalizedWidth, -1, 1);
  return {
    ...baseState,
    headX: stable((Number(baseState.headX) || 0) + ((pose.x / modelWidth) * FOLLOW_THROUGH_FACTOR)),
    headY: stable((Number(baseState.headY) || 0) + ((pose.y / modelHeight) * FOLLOW_THROUGH_FACTOR)),
    bodyRotation: stable(
      (Number(baseState.bodyRotation) || 0)
      + (xRatio * BODY_ROTATION_X_DEG)
      + (yRatio * BODY_ROTATION_Y_DEG),
    ),
  };
}

export function createMotionPreviewRunner({
  getRuntime,
  getConfig,
  requestAnimationFrameRef = globalThis.requestAnimationFrame,
  cancelAnimationFrameRef = globalThis.cancelAnimationFrame,
  onWaiting = null,
  onOnceFinished = null,
} = {}) {
  if (typeof getRuntime !== 'function') throw new TypeError('getRuntime must be a function');
  if (typeof getConfig !== 'function') throw new TypeError('getConfig must be a function');
  if (typeof requestAnimationFrameRef !== 'function') {
    throw new TypeError('requestAnimationFrameRef must be a function');
  }
  if (typeof cancelAnimationFrameRef !== 'function') {
    throw new TypeError('cancelAnimationFrameRef must be a function');
  }

  let activeMotion = null;
  let activeOnce = null; // normalized finite one-shot (jump/clone) or null for the explicit loop
  let startedAt = null;
  let frameHandle = null;
  let generation = 0;
  let boundRenderer = null;
  let boundAvatar = null;
  let boundRoot = null;
  let originalRootTranslate = '';
  let originalRootWillChange = '';

  function restoreBoundRuntime() {
    if (boundRoot) {
      boundRoot.style.translate = originalRootTranslate;
      boundRoot.style.willChange = originalRootWillChange;
      delete boundRoot.dataset.motionPreview;
    }
    if (supportsMotionPreview(boundRenderer) && boundAvatar?.getState) {
      try {
        boundRenderer.applyState(boundAvatar.getState());
      } catch {
        // A remounted/destroyed renderer may reject state. The next frame binds the
        // replacement runtime, while cleanup of the detached root is still complete.
      }
    }
    boundRenderer = null;
    boundAvatar = null;
    boundRoot = null;
    originalRootTranslate = '';
    originalRootWillChange = '';
  }

  function bindCurrentRuntime() {
    const current = getRuntime();
    if (!supportsMotionPreview(current?.renderer) || !current?.avatar?.getState) {
      restoreBoundRuntime();
      return null;
    }
    const root = current.renderer.getOutputElement();
    if (!root) {
      restoreBoundRuntime();
      return null;
    }
    if (current.renderer !== boundRenderer || root !== boundRoot) {
      restoreBoundRuntime();
      boundRenderer = current.renderer;
      boundAvatar = current.avatar;
      boundRoot = root;
      originalRootTranslate = root.style.translate ?? '';
      originalRootWillChange = root.style.willChange ?? '';
    }
    return { ...current, root };
  }

  function scheduleFrame(currentGeneration) {
    frameHandle = requestAnimationFrameRef((timestamp) => renderFrame(timestamp, currentGeneration));
  }

  function renderFrame(timestamp, currentGeneration) {
    frameHandle = null;
    if (!activeMotion || currentGeneration !== generation) return;
    const current = bindCurrentRuntime();
    if (!current) {
      onWaiting?.();
      scheduleFrame(currentGeneration);
      return;
    }

    if (startedAt == null) startedAt = timestamp;
    const elapsedMs = Math.max(0, timestamp - startedAt);
    if (activeOnce) {
      const sample = sampleOneShotMotion(activeOnce, elapsedMs);
      if (sample.done) { const finished = activeOnce; stop(); onOnceFinished?.(finished); return; } // finite: restore the root and end exactly once
      current.root.style.translate = `${sample.x}px ${sample.y}px`;
      current.root.style.willChange = 'translate';
      current.root.dataset.motionPreview = `${activeMotion}-once`;
      scheduleFrame(currentGeneration);
      return;
    }
    const config = getConfig(activeMotion);
    const pose = sampleMotionPreview(activeMotion, elapsedMs, config);
    current.root.style.translate = `${pose.x}px ${pose.y}px`;
    current.root.style.willChange = 'translate';
    current.root.dataset.motionPreview = activeMotion;

    // Jump and clone intentionally move the whole character root only.
    // Keeping head/body pose untouched prevents split-layer neck jitter and
    // rotation-origin drift from making these simple motions look diagonal.
    if (activeMotion === 'shuttle') {
      const baseState = current.avatar.getState();
      current.renderer.applyState(previewState(baseState, pose, current.model, config.width));
    }

    scheduleFrame(currentGeneration);
  }

  function cancelScheduledFrame() {
    if (frameHandle != null) cancelAnimationFrameRef(frameHandle);
    frameHandle = null;
  }

  function start(type) {
    if (!MOTION_PREVIEW_DEFINITIONS[type]) throw new RangeError(`Unknown motion preview type: ${type}`);
    if (activeMotion === type) {
      stop();
      return false;
    }
    cancelScheduledFrame();
    generation += 1;
    restoreBoundRuntime();
    activeMotion = type;
    activeOnce = null;
    startedAt = null;
    scheduleFrame(generation);
    return true;
  }

  /** Finite playback (jump/clone only): `cycles` repetitions, then auto-stop back to rest. */
  function playOnce(type, { width, speed, cycles = 1 } = {}) {
    const normalized = normalizeOneShotMotion({ type, width, speed, cycles });
    cancelScheduledFrame();
    generation += 1;
    restoreBoundRuntime();
    activeMotion = normalized.type;
    activeOnce = normalized;
    startedAt = null;
    scheduleFrame(generation);
    return normalized;
  }

  function stop() {
    const previous = activeMotion;
    activeMotion = null;
    activeOnce = null;
    startedAt = null;
    generation += 1;
    cancelScheduledFrame();
    restoreBoundRuntime();
    return Boolean(previous);
  }

  return Object.freeze({
    start,
    playOnce,
    stop,
    destroy: stop,
    isPlayingOnce() {
      return activeOnce != null;
    },
    getActiveMotion() {
      return activeMotion;
    },
    isRunning() {
      return activeMotion != null;
    },
  });
}

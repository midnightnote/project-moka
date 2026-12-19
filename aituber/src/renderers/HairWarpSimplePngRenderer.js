import { resolveAvatarAssetUrl } from '../asset-url.js';
import { EarPivotIdleSimplePngRenderer } from './EarPivotIdleSimplePngRenderer.js';

const HAIR_PARTS = Object.freeze({
  hair_front_layer: 'frontAngleMultipliers',
  hair_front: 'frontAngleMultipliers',
  hair_back: 'backAngleMultipliers',
});
const DEFAULT_POINT_COUNT = 9;
const MIN_POINT_COUNT = 5;
const MAX_POINT_COUNT = 9;
const DEFAULT_OVERLAP_PX = 5;
const DEFAULT_FRONT_MULTIPLIERS = Object.freeze([0, 0.18, 0.38, 0.62, 0.86, 1.05]);
const DEFAULT_BACK_MULTIPLIERS = Object.freeze([0, 0.22, 0.48, 0.78, 1.08, 1.35]);
const DEFAULT_HAIR_IDLE_ROTATION_AMPLITUDE = 2.0;
const DEFAULT_HAIR_IDLE_PERIOD_MS = 3000;

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be a finite number`);
  return number;
}

function nonNegative(value, label) {
  const number = finite(value, label);
  if (number < 0) throw new TypeError(`${label} must be a non-negative finite number`);
  return number;
}

function positive(value, label) {
  const number = finite(value, label);
  if (number <= 0) throw new TypeError(`${label} must be a positive finite number`);
  return number;
}

function stableNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) < 0.000001) return 0;
  return Number(number.toFixed(6));
}

function stablePercent(value) {
  return Number(Number(value).toFixed(4));
}

function normalizePointCount(value) {
  const pointCount = Number(value);
  if (!Number.isInteger(pointCount) || pointCount < MIN_POINT_COUNT || pointCount > MAX_POINT_COUNT) {
    throw new TypeError(`hairWarp.pointCount must be an integer between ${MIN_POINT_COUNT} and ${MAX_POINT_COUNT}`);
  }
  return pointCount;
}

function resampleValues(values, targetLength) {
  if (!Array.isArray(values) || values.length === 0) return Array(targetLength).fill(0);
  if (values.length === targetLength) return [...values];
  if (targetLength === 1) return [values[Math.floor(values.length / 2)]];
  if (values.length === 1) return Array(targetLength).fill(values[0]);

  return Array.from({ length: targetLength }, (_unused, index) => {
    const position = index * (values.length - 1) / (targetLength - 1);
    const lowerIndex = Math.floor(position);
    const upperIndex = Math.min(values.length - 1, Math.ceil(position));
    if (lowerIndex === upperIndex) return stableNumber(values[lowerIndex]);
    const ratio = position - lowerIndex;
    return stableNumber(values[lowerIndex] + ((values[upperIndex] - values[lowerIndex]) * ratio));
  });
}

function normalizeMultiplierArray(values, expectedLength, label) {
  if (!Array.isArray(values) || values.length !== expectedLength) {
    throw new TypeError(`${label} must contain exactly ${expectedLength} values`);
  }
  return values.map((value, index) => finite(value, `${label}[${index}]`));
}

function createDefaultTuning() {
  return {
    pointCount: DEFAULT_POINT_COUNT,
    overlapPx: DEFAULT_OVERLAP_PX,
    frontAngleMultipliers: resampleValues(DEFAULT_FRONT_MULTIPLIERS, DEFAULT_POINT_COUNT - 1),
    backAngleMultipliers: resampleValues(DEFAULT_BACK_MULTIPLIERS, DEFAULT_POINT_COUNT - 1),
  };
}

function normalizeTuning(current, patch = {}) {
  if (!patch || typeof patch !== 'object') throw new TypeError('hairWarpTuning must be an object');
  const base = current ?? createDefaultTuning();
  const pointCount = patch.pointCount == null ? base.pointCount : normalizePointCount(patch.pointCount);
  const segmentCount = pointCount - 1;
  const pointCountChanged = pointCount !== base.pointCount;
  const overlapPx = patch.overlapPx == null
    ? base.overlapPx
    : nonNegative(patch.overlapPx, 'hairWarp.overlapPx');

  const frontBase = pointCountChanged
    ? resampleValues(base.frontAngleMultipliers, segmentCount)
    : [...base.frontAngleMultipliers];
  const backBase = pointCountChanged
    ? resampleValues(base.backAngleMultipliers, segmentCount)
    : [...base.backAngleMultipliers];

  return {
    pointCount,
    overlapPx,
    frontAngleMultipliers: patch.frontAngleMultipliers == null
      ? frontBase
      : normalizeMultiplierArray(
        patch.frontAngleMultipliers,
        segmentCount,
        'hairWarp.frontAngleMultipliers',
      ),
    backAngleMultipliers: patch.backAngleMultipliers == null
      ? backBase
      : normalizeMultiplierArray(
        patch.backAngleMultipliers,
        segmentCount,
        'hairWarp.backAngleMultipliers',
      ),
  };
}

function cloneTuning(tuning) {
  return Object.freeze({
    pointCount: tuning.pointCount,
    overlapPx: tuning.overlapPx,
    frontAngleMultipliers: Object.freeze([...tuning.frontAngleMultipliers]),
    backAngleMultipliers: Object.freeze([...tuning.backAngleMultipliers]),
  });
}

function createDefaultHairIdleTuning() {
  return {
    rotationAmplitude: DEFAULT_HAIR_IDLE_ROTATION_AMPLITUDE,
    periodMs: DEFAULT_HAIR_IDLE_PERIOD_MS,
  };
}

function normalizeHairIdleTuning(current, patch = {}) {
  if (!patch || typeof patch !== 'object') throw new TypeError('hairIdleTuning must be an object');
  const merged = { ...current, ...patch };
  return {
    rotationAmplitude: nonNegative(merged.rotationAmplitude, 'hairIdle.rotationAmplitude'),
    periodMs: positive(merged.periodMs, 'hairIdle.periodMs'),
  };
}

function cloneHairIdleTuning(tuning) {
  return Object.freeze({ ...tuning });
}

function insetWithOverlap(percent, overlapPx, outerEdge) {
  const normalized = stablePercent(percent);
  if (outerEdge || overlapPx <= 0) return `${normalized}%`;
  return `calc(${normalized}% - ${stableNumber(overlapPx)}px)`;
}

function verticalSegmentClipPath(index, segmentCount, overlapPx = 0) {
  const startPercent = (index / segmentCount) * 100;
  const endPercent = ((index + 1) / segmentCount) * 100;
  const topInset = insetWithOverlap(startPercent, overlapPx, index === 0);
  const bottomInset = insetWithOverlap(100 - endPercent, overlapPx, index === segmentCount - 1);
  return `inset(${topInset} 0 ${bottomInset} 0)`;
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

function findSourceImage(node) {
  for (const child of node?.children ?? []) {
    if (
      String(child.tagName ?? '').toLowerCase() === 'img'
      && child.dataset?.hairWarpSliceImage !== 'true'
    ) return child;
  }
  return null;
}

function configureSliceImage(image, part) {
  image.src = resolveAvatarAssetUrl(part.asset);
  image.alt = '';
  image.draggable = false;
  image.style.display = 'block';
  image.style.userSelect = 'none';
  image.style.pointerEvents = 'none';
  image.style.width = part.width != null ? '100%' : 'auto';
  image.style.height = part.height != null ? '100%' : 'auto';
  image.dataset.hairWarpSliceImage = 'true';
}

function parseRotation(value) {
  const match = /^\s*(-?[\d.]+)deg\s*$/.exec(String(value ?? ''));
  return match ? Number(match[1]) : 0;
}

/**
 * Reconstructs hair images from vertically stacked slices, borrowing the same
 * clip/overlap/angle-profile approach used by the upper-lid warp. The hair node
 * keeps the existing secondary-motion translation, but its individual secondary
 * rotation is consumed each frame and moved onto the slices so every bend uses
 * the same top-center pivot instead of mixing authored and slice pivots.
 *
 * Lower slices use progressively larger multipliers, so one PNG can approximate
 * a simple hair chain without introducing a mesh or physics engine.
 */
export class HairWarpSimplePngRenderer extends EarPivotIdleSimplePngRenderer {
  #document;
  #requestAnimationFrame;
  #cancelAnimationFrame;
  #parts = new Map();
  #entries = new Map();
  #frameHandle = null;
  #running = false;
  #generation = 0;
  #secondaryEnabled = true;
  #tuning;
  #hairIdleTuning;
  #startedAt = null;

  constructor({
    documentRef = globalThis.document,
    hairWarpTuning = null,
    hairIdleTuning = null,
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
    this.#document = documentRef;
    this.#requestAnimationFrame = typeof requestAnimationFrameRef === 'function'
      ? requestAnimationFrameRef
      : null;
    this.#cancelAnimationFrame = typeof cancelAnimationFrameRef === 'function'
      ? cancelAnimationFrameRef
      : null;
    this.#tuning = normalizeTuning(createDefaultTuning(), hairWarpTuning ?? {});
    this.#hairIdleTuning = normalizeHairIdleTuning(createDefaultHairIdleTuning(), hairIdleTuning ?? {});
  }

  mount(options) {
    super.mount(options);
    this.#parts = new Map((options?.model?.layout?.parts ?? []).map((part) => [part.id, part]));
    this.#secondaryEnabled = this.getSecondaryMotionTuning().enabled;
    this.#rebuildHairSlices();
    this.#start();
    return this;
  }

  applyState(state) {
    super.applyState(state);
    this.#start();
  }

  getHairIdleTuning() {
    return cloneHairIdleTuning(this.#hairIdleTuning);
  }

  setHairIdleTuning(patch = {}) {
    this.#hairIdleTuning = normalizeHairIdleTuning(this.#hairIdleTuning, patch);
    return this.getHairIdleTuning();
  }

  resetHairIdleTuning() {
    this.#hairIdleTuning = createDefaultHairIdleTuning();
    return this.getHairIdleTuning();
  }

  setSecondaryMotionTuning(patch = {}) {
    const result = super.setSecondaryMotionTuning(patch);
    this.#secondaryEnabled = result.enabled;
    if (this.#secondaryEnabled) {
      this.#start();
    } else {
      this.#stop();
      this.#resetSliceRotations();
    }
    return result;
  }

  resetSecondaryMotionTuning() {
    const result = super.resetSecondaryMotionTuning();
    this.#secondaryEnabled = result.enabled;
    this.#start();
    return result;
  }

  getHairWarpTuning() {
    return cloneTuning(this.#tuning);
  }

  setHairWarpTuning(patch = {}) {
    const previousPointCount = this.#tuning.pointCount;
    const previousOverlapPx = this.#tuning.overlapPx;
    const next = normalizeTuning(this.#tuning, patch);
    this.#tuning = next;

    if (this.getOutputElement()) {
      if (previousPointCount !== next.pointCount) {
        this.#rebuildHairSlices();
      } else if (previousOverlapPx !== next.overlapPx) {
        this.#applySliceClipPaths();
      }
      this.#applyCurrentBend();
    }
    this.#start();
    return this.getHairWarpTuning();
  }

  resetHairWarpTuning() {
    this.#tuning = createDefaultTuning();
    if (this.getOutputElement()) {
      this.#rebuildHairSlices();
      this.#applyCurrentBend();
    }
    this.#start();
    return this.getHairWarpTuning();
  }

  destroy() {
    this.#stop();
    this.#restoreHairSources();
    this.#parts.clear();
    this.#entries.clear();
    super.destroy();
  }

  #rebuildHairSlices() {
    this.#restoreHairSources();
    const root = this.getOutputElement();
    const segmentCount = this.#tuning.pointCount - 1;

    for (const [partId] of Object.entries(HAIR_PARTS)) {
      const node = findPart(root, partId);
      const sourceImage = findSourceImage(node);
      const part = this.#parts.get(partId);
      const renderType = part?.renderType ?? (part?.asset ? 'image' : 'group');
      if (!node || !sourceImage || !part || renderType !== 'image') continue;

      const entry = {
        node,
        sourceImage,
        slices: [],
        originalVisibility: sourceImage.style.visibility ?? '',
      };
      sourceImage.style.visibility = 'hidden';
      sourceImage.dataset.hairWarpSource = 'true';

      for (let index = 0; index < segmentCount; index += 1) {
        const slice = this.#document.createElement('div');
        slice.dataset.hairWarpPart = partId;
        slice.dataset.hairWarpSegment = String(index);
        Object.assign(slice.style, {
          position: 'absolute',
          left: '0',
          top: '0',
          width: '100%',
          clipPath: verticalSegmentClipPath(index, segmentCount, this.#tuning.overlapPx),
          transformOrigin: '50% 0%',
          transform: 'rotate(0deg)',
          pointerEvents: 'none',
          willChange: 'transform',
        });

        const image = this.#document.createElement('img');
        configureSliceImage(image, part);
        slice.appendChild(image);
        node.appendChild(slice);
        entry.slices.push(slice);
      }
      this.#entries.set(partId, entry);
    }
  }

  #applySliceClipPaths() {
    const segmentCount = this.#tuning.pointCount - 1;
    for (const entry of this.#entries.values()) {
      entry.slices.forEach((slice, index) => {
        slice.style.clipPath = verticalSegmentClipPath(
          index,
          segmentCount,
          this.#tuning.overlapPx,
        );
      });
    }
  }

  #start() {
    if (
      this.#running
      || !this.#secondaryEnabled
      || !this.#requestAnimationFrame
      || this.#entries.size === 0
    ) return false;
    this.#running = true;
    this.#startedAt = null;
    const generation = ++this.#generation;
    this.#schedule(generation);
    return true;
  }

  #stop() {
    this.#running = false;
    this.#generation += 1;
    this.#startedAt = null;
    if (this.#frameHandle != null && this.#cancelAnimationFrame) {
      this.#cancelAnimationFrame(this.#frameHandle);
    }
    this.#frameHandle = null;
  }

  #schedule(generation) {
    this.#frameHandle = this.#requestAnimationFrame((timestamp) => {
      this.#onFrame(timestamp, generation);
    });
  }

  #onFrame(timestamp, generation) {
    if (!this.#running || generation !== this.#generation || !this.#secondaryEnabled) return;
    const time = Number.isFinite(timestamp) ? timestamp : 0;
    if (this.#startedAt == null) this.#startedAt = time;
    const elapsedMs = Math.max(0, time - this.#startedAt);
    this.#applyCurrentBend(elapsedMs);
    this.#schedule(generation);
  }

  #applyCurrentBend(elapsedMs = 0) {
    for (const [partId, entry] of this.#entries.entries()) {
      if (!entry.node.parentNode) continue;
      const tuningKey = HAIR_PARTS[partId];
      const multipliers = this.#tuning[tuningKey];
      const delayedRotation = parseRotation(entry.node.style.rotate);

      // Hair idle must not snap to zero when speech starts: keep one continuous
      // time-based wave across speaking and silent frames. Only hair parts are
      // affected; accessories retain their independent secondary motion.
      let idleRotation = 0;
      if (this.#hairIdleTuning.rotationAmplitude > 0) {
        const phase = (elapsedMs / this.#hairIdleTuning.periodMs) * Math.PI * 2;
        idleRotation = Math.sin(phase) * this.#hairIdleTuning.rotationAmplitude;
      }
      const baseAngle = delayedRotation + idleRotation;

      // SecondaryMotion owns the delayed angle calculation, but HairWarp owns
      // how that angle is rendered. Consume the parent individual rotation before
      // paint so the authored center transform-origin cannot shift the scalp root.
      entry.node.style.rotate = '0deg';
      entry.slices.forEach((slice, index) => {
        const multiplier = multipliers[index] ?? 0;
        const angle = stableNumber(baseAngle * multiplier);
        slice.style.transform = `rotate(${angle}deg)`;
      });
    }
  }

  #resetSliceRotations() {
    for (const entry of this.#entries.values()) {
      for (const slice of entry.slices) slice.style.transform = 'rotate(0deg)';
    }
  }

  #restoreHairSources() {
    for (const entry of this.#entries.values()) {
      for (const slice of entry.slices) {
        if (slice.parentNode) slice.parentNode.removeChild(slice);
      }
      entry.sourceImage.style.visibility = entry.originalVisibility;
      delete entry.sourceImage.dataset.hairWarpSource;
    }
    this.#entries.clear();
  }
}

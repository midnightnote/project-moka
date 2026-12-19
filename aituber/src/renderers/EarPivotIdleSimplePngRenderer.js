import { PartOscillationSimplePngRenderer } from './PartOscillationSimplePngRenderer.js';
import {
  DEFAULT_ALPHA_VISIBLE_THRESHOLD,
  measureAlphaVisibleBounds,
  resolveImageLocalSize,
  resolveInnerEdgePivot,
} from '../image-alpha-visible-bounds.js';

const EAR_PART_IDS = Object.freeze(['ear_l', 'ear_r']);
const TAIL_PART_ID = 'tail';
const PIVOT_PART_IDS = Object.freeze([...EAR_PART_IDS, TAIL_PART_ID]);
const DEFAULT_IDLE_ROTATION_AMPLITUDE = 2.4;
const DEFAULT_IDLE_PERIOD_MS = 2600;
const NEUTRAL_ROTATE = '';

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

function findPart(root, partId) {
  if (!root) return null;
  if (root.dataset?.partId === partId) return root;
  for (const child of root.children ?? []) {
    const found = findPart(child, partId);
    if (found) return found;
  }
  return null;
}

function findImageChild(node) {
  for (const child of node?.children ?? []) {
    if (String(child.tagName ?? '').toLowerCase() === 'img') return child;
  }
  return null;
}

function parseRotation(value) {
  const match = /^\s*(-?[\d.]+)deg\s*$/.exec(String(value ?? ''));
  return match ? Number(match[1]) : 0;
}

function normalizeTuning(current, patch = {}) {
  if (!patch || typeof patch !== 'object') throw new TypeError('earPivotIdleTuning must be an object');
  const merged = { ...current, ...patch };
  return {
    idleRotationAmplitude: nonNegative(
      merged.idleRotationAmplitude,
      'earPivotIdle.idleRotationAmplitude',
    ),
    idlePeriodMs: positive(merged.idlePeriodMs, 'earPivotIdle.idlePeriodMs'),
  };
}

function cloneTuning(tuning) {
  return Object.freeze({ ...tuning });
}

/**
 * Final renderer layer for cow-ear and tail rotation pivots.
 *
 * SecondaryMotionSimplePngRenderer and PartOscillationSimplePngRenderer
 * continue to own delayed-follow and self-driven oscillation rotation
 * calculation. This adapter moves only the final composed rotation from the
 * authored part node to its child image. The image rotates around an
 * alpha-visible edge: for ears, the edge nearest the head (left ear: visible
 * right edge, right ear: visible left edge); for tail, the top edge in local
 * (pre part-level rotation/scale) image space, where the authored art has its
 * root. Pivoting there -- instead of around the authored node's own center,
 * which is where the part's node-level `rotate`/`translate` CSS individual
 * properties are anchored -- keeps the attachment point fixed in place while
 * only the free end of the part swings, because an off-center point rotated
 * around the node's own center necessarily traces an arc away from its
 * resting position. Transparent PNG padding never becomes the hinge.
 *
 * A small mirrored idle rotation is added to ears while not speaking. Tail
 * keeps its own idle motion sources (SecondaryMotionSimplePngRenderer's tail
 * idle amplitude, composed with PartOscillationSimplePngRenderer's self-driven
 * oscillation) upstream, so no extra idle sine is added here for tail -- this
 * layer only relocates the already-composed rotation to the correct pivot.
 * If alpha sampling is unavailable for a part, its existing node rotation is
 * left untouched and idle motion is skipped rather than inventing a pivot
 * from the transparent image box.
 */
export class EarPivotIdleSimplePngRenderer extends PartOscillationSimplePngRenderer {
  #document;
  #parts = new Map();
  #pivots = new Map();
  #pendingLoads = new Map();
  #speaking = false;
  #secondaryEnabled = true;
  #tuning;

  constructor({
    documentRef = globalThis.document,
    earPivotIdleTuning = null,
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
    this.#tuning = normalizeTuning({
      idleRotationAmplitude: DEFAULT_IDLE_ROTATION_AMPLITUDE,
      idlePeriodMs: DEFAULT_IDLE_PERIOD_MS,
    }, earPivotIdleTuning ?? {});
  }

  mount(options) {
    super.mount(options);
    this.#parts = new Map((options?.model?.layout?.parts ?? []).map((part) => [part.id, part]));
    this.#secondaryEnabled = this.getSecondaryMotionTuning().enabled;
    this.#installEarPivots();
    if (!this.#shouldRun()) this.#clearEarImageRotations();
    return this;
  }

  applyState(state) {
    this.#speaking = Boolean(state?.speaking);
    super.applyState(state);
  }

  setSecondaryMotionTuning(patch = {}) {
    const result = super.setSecondaryMotionTuning(patch);
    this.#secondaryEnabled = result.enabled;
    if (!this.#shouldRun()) this.#clearEarImageRotations();
    return result;
  }

  resetSecondaryMotionTuning() {
    const result = super.resetSecondaryMotionTuning();
    this.#secondaryEnabled = result.enabled;
    if (!this.#shouldRun()) this.#clearEarImageRotations();
    return result;
  }

  setPartOscillationEnabled(enabled) {
    const result = super.setPartOscillationEnabled(enabled);
    if (!this.#shouldRun()) this.#clearEarImageRotations();
    return result;
  }

  getEarPivotIdleTuning() {
    return cloneTuning(this.#tuning);
  }

  setEarPivotIdleTuning(patch = {}) {
    this.#tuning = normalizeTuning(this.#tuning, patch);
    return this.getEarPivotIdleTuning();
  }

  resetEarPivotIdleTuning() {
    this.#tuning = normalizeTuning({
      idleRotationAmplitude: DEFAULT_IDLE_ROTATION_AMPLITUDE,
      idlePeriodMs: DEFAULT_IDLE_PERIOD_MS,
    });
    return this.getEarPivotIdleTuning();
  }

  destroy() {
    for (const cleanup of this.#pendingLoads.values()) cleanup();
    this.#pendingLoads.clear();
    this.#restoreEarImages();
    this.#parts.clear();
    this.#pivots.clear();
    super.destroy();
  }

  #installEarPivots() {
    for (const cleanup of this.#pendingLoads.values()) cleanup();
    this.#pendingLoads.clear();
    this.#restoreEarImages();
    const root = this.getOutputElement();

    for (const partId of PIVOT_PART_IDS) {
      const node = findPart(root, partId);
      const image = findImageChild(node);
      const part = this.#parts.get(partId);
      if (!node || !image || !part) continue;

      const install = () => {
        this.#pendingLoads.delete(partId);
        if (this.#installEarPivot(node, image, part) && !this.#shouldRun()) {
          this.#clearEarImageRotations();
        }
      };

      if (image.complete === true && Number(image.naturalWidth) > 0 && Number(image.naturalHeight) > 0) {
        install();
      } else if (typeof image.addEventListener === 'function') {
        const onLoad = () => install();
        image.addEventListener('load', onLoad, { once: true });
        this.#pendingLoads.set(partId, () => image.removeEventListener?.('load', onLoad));
      }
    }
  }

  #installEarPivot(node, image, part) {
    if (!node.parentNode || image.parentNode !== node) return false;
    const localSize = resolveImageLocalSize(part, image);
    if (!localSize) return false;

    let bounds = null;
    try {
      bounds = measureAlphaVisibleBounds(this.#document, image, localSize, {
        alphaThreshold: DEFAULT_ALPHA_VISIBLE_THRESHOLD,
      });
    } catch (error) {
      console.warn('[aituber:ear-pivot] alpha-visible bounds detection failed', error);
      return false;
    }
    if (!bounds) return false;

    const pivot = resolveInnerEdgePivot(part.id, bounds);
    this.#pivots.set(part.id, {
      node,
      image,
      pivot,
      originalTransformOrigin: image.style.transformOrigin ?? '',
      originalRotate: image.style.rotate ?? '',
      originalWillChange: image.style.willChange ?? '',
    });
    image.style.transformOrigin = `${stableNumber(pivot.x)}px ${stableNumber(pivot.y)}px`;
    image.style.willChange = 'rotate';
    image.dataset.secondaryEarPivot = `${stableNumber(pivot.x)},${stableNumber(pivot.y)}`;
    image.dataset.secondaryEarPivotEdge = pivot.edge;
    image.dataset.secondaryEarPivotSource = 'alpha';
    return true;
  }

  // Runs whenever either upstream layer that writes the authored node's
  // individual rotate/translate (SecondaryMotionSimplePngRenderer's delayed
  // follow, or PartOscillationSimplePngRenderer's own fallback loop while
  // secondary motion is off) may currently be producing a value that needs
  // relocating to the alpha-visible pivot. This intentionally does not key
  // off `#secondaryEnabled` alone: tail/ear oscillation keeps animating via
  // PartOscillationSimplePngRenderer's own RAF loop even when secondary
  // motion is disabled, and that rotation needs the same pivot correction.
  #shouldRun() {
    return this.#pivots.size > 0
      && (this.#secondaryEnabled || this.isPartOscillationRunning());
  }

  // Overridden hook from SecondaryMotionSimplePngRenderer (via
  // PartOscillationSimplePngRenderer): called synchronously, once per target
  // node, inside secondary motion's own single RAF tick. Lets this layer's
  // relocation of the node's rotate value run to the pivot right after it is
  // written, in the same function call graph as the producer, instead of a
  // second independently-scheduled RAF loop racing it.
  applySecondaryNodeOffset(node, groupName, offset, elapsedMs) {
    super.applySecondaryNodeOffset(node, groupName, offset, elapsedMs);
    this.#relocateToPivotByNode(node, elapsedMs);
  }

  // Overridden hook from PartOscillationSimplePngRenderer's own fallback RAF
  // loop (active only while secondary motion is not running): mirrors the
  // hook above so the pivot relocation runs synchronously regardless of which
  // of the two producer loops is currently driving this tick.
  onOwnOscillationNode(node, part, elapsedMs) {
    super.onOwnOscillationNode(node, part, elapsedMs);
    this.#relocateToPivotByNode(node, elapsedMs);
  }

  #relocateToPivotByNode(node, elapsedMs) {
    for (const [partId, entry] of this.#pivots.entries()) {
      if (entry.node !== node) continue;
      if (!entry.node.parentNode || entry.image.parentNode !== entry.node) continue;

      const delayedRotation = parseRotation(entry.node.style.rotate);
      let idleRotation = 0;
      if (partId !== TAIL_PART_ID && !this.#speaking && this.#tuning.idleRotationAmplitude > 0) {
        const sideSign = partId === 'ear_l' ? -1 : 1;
        const phase = (elapsedMs / this.#tuning.idlePeriodMs) * Math.PI * 2;
        idleRotation = Math.sin(phase) * this.#tuning.idleRotationAmplitude * sideSign;
      }

      entry.node.style.rotate = '0deg';
      entry.image.style.rotate = `${stableNumber(delayedRotation + idleRotation)}deg`;
    }
  }

  #clearEarImageRotations() {
    for (const entry of this.#pivots.values()) entry.image.style.rotate = NEUTRAL_ROTATE;
  }

  #restoreEarImages() {
    for (const entry of this.#pivots.values()) {
      entry.image.style.transformOrigin = entry.originalTransformOrigin;
      entry.image.style.rotate = entry.originalRotate;
      entry.image.style.willChange = entry.originalWillChange;
      delete entry.image.dataset.secondaryEarPivot;
      delete entry.image.dataset.secondaryEarPivotEdge;
      delete entry.image.dataset.secondaryEarPivotSource;
    }
  }
}

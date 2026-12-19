import { resolveAvatarAssetUrl } from '../asset-url.js';
import { HairWarpSimplePngRenderer } from './HairWarpSimplePngRenderer.js';

const ACCESSORY_PARTS = Object.freeze({
  flower: Object.freeze({
    tuningKey: 'flowerAngleMultipliers',
    rootEdge: 'bottom',
    translationBendGainKey: 'flowerTranslationBendGain',
  }),
  lanyard: Object.freeze({ tuningKey: 'lanyardAngleMultipliers', rootEdge: 'top' }),
});

const TERMINAL_PARTS = Object.freeze({
  name_tag: Object.freeze({
    tuningKey: 'nameTagTerminalMultiplier',
    transformOrigin: '50% 0%',
    sourcePartId: 'lanyard',
  }),
});

const DEFAULT_POINT_COUNT = 9;
const MIN_POINT_COUNT = 5;
const MAX_POINT_COUNT = 9;
const DEFAULT_OVERLAP_PX = 5;
const DEFAULT_FLOWER_MULTIPLIERS = Object.freeze([0, 0.16, 0.36, 0.62, 0.9, 1.2]);
const DEFAULT_LANYARD_MULTIPLIERS = Object.freeze([0, 0.14, 0.34, 0.6, 0.9, 1.2]);
const DEFAULT_NAME_TAG_TERMINAL_MULTIPLIER = 1.35;
const DEFAULT_FLOWER_TRANSLATION_BEND_GAIN = 1;
const FLOWER_TRANSLATION_BEND_CLAMP_DEG = 60;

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
    throw new TypeError(`accessoryWarp.pointCount must be an integer between ${MIN_POINT_COUNT} and ${MAX_POINT_COUNT}`);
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
    flowerAngleMultipliers: resampleValues(DEFAULT_FLOWER_MULTIPLIERS, DEFAULT_POINT_COUNT - 1),
    lanyardAngleMultipliers: resampleValues(DEFAULT_LANYARD_MULTIPLIERS, DEFAULT_POINT_COUNT - 1),
    nameTagTerminalMultiplier: DEFAULT_NAME_TAG_TERMINAL_MULTIPLIER,
    flowerTranslationBendGain: DEFAULT_FLOWER_TRANSLATION_BEND_GAIN,
  };
}

function normalizeTuning(current, patch = {}) {
  if (!patch || typeof patch !== 'object') throw new TypeError('accessoryWarpTuning must be an object');
  const base = current ?? createDefaultTuning();
  const pointCount = patch.pointCount == null ? base.pointCount : normalizePointCount(patch.pointCount);
  const segmentCount = pointCount - 1;
  const pointCountChanged = pointCount !== base.pointCount;
  const overlapPx = patch.overlapPx == null
    ? base.overlapPx
    : nonNegative(patch.overlapPx, 'accessoryWarp.overlapPx');
  const flowerBase = pointCountChanged
    ? resampleValues(base.flowerAngleMultipliers, segmentCount)
    : [...base.flowerAngleMultipliers];
  const lanyardBase = pointCountChanged
    ? resampleValues(base.lanyardAngleMultipliers, segmentCount)
    : [...base.lanyardAngleMultipliers];

  return {
    pointCount,
    overlapPx,
    flowerAngleMultipliers: patch.flowerAngleMultipliers == null
      ? flowerBase
      : normalizeMultiplierArray(
        patch.flowerAngleMultipliers,
        segmentCount,
        'accessoryWarp.flowerAngleMultipliers',
      ),
    lanyardAngleMultipliers: patch.lanyardAngleMultipliers == null
      ? lanyardBase
      : normalizeMultiplierArray(
        patch.lanyardAngleMultipliers,
        segmentCount,
        'accessoryWarp.lanyardAngleMultipliers',
      ),
    nameTagTerminalMultiplier: patch.nameTagTerminalMultiplier == null
      ? base.nameTagTerminalMultiplier
      : nonNegative(patch.nameTagTerminalMultiplier, 'accessoryWarp.nameTagTerminalMultiplier'),
    flowerTranslationBendGain: patch.flowerTranslationBendGain == null
      ? base.flowerTranslationBendGain
      : finite(patch.flowerTranslationBendGain, 'accessoryWarp.flowerTranslationBendGain'),
  };
}

function cloneTuning(tuning) {
  return Object.freeze({
    pointCount: tuning.pointCount,
    overlapPx: tuning.overlapPx,
    flowerAngleMultipliers: Object.freeze([...tuning.flowerAngleMultipliers]),
    lanyardAngleMultipliers: Object.freeze([...tuning.lanyardAngleMultipliers]),
    nameTagTerminalMultiplier: tuning.nameTagTerminalMultiplier,
    flowerTranslationBendGain: tuning.flowerTranslationBendGain,
  });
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
      && child.dataset?.accessoryWarpSliceImage !== 'true'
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
  image.dataset.accessoryWarpSliceImage = 'true';
}

function parseRotation(value) {
  const match = /^\s*(-?[\d.]+)deg\s*$/.exec(String(value ?? ''));
  return match ? Number(match[1]) : 0;
}

function parseTranslateX(value) {
  const match = /^\s*(-?[\d.]+)(?:px)?/.exec(String(value ?? ''));
  return match ? Number(match[1]) : 0;
}

function clampDeg(value, limit) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-limit, Math.min(limit, value));
}

/**
 * Converts the lateral secondary-motion follow-through offset already applied to
 * the flower node (see SecondaryMotionSimplePngRenderer's "hair" group) into an
 * additional bend angle, so a sideways head/body move (e.g. the clone-jutsu motion
 * preview) reads as inertia instead of only a rigid translate.
 */
function translationBendAngle(entry, gain) {
  if (!Number.isFinite(gain) || gain === 0) return 0;
  const translateX = parseTranslateX(entry.node.style.translate);
  if (translateX === 0) return 0;
  const length = rootToTipLength(entry);
  if (!(length > 0)) return 0;
  const radians = Math.atan2(-translateX, length);
  const degrees = (radians * 180) / Math.PI;
  return clampDeg(degrees * gain, FLOWER_TRANSLATION_BEND_CLAMP_DEG);
}

function scaleAxis(part, axis) {
  const value = Number(part?.scale?.[axis]);
  return Number.isFinite(value) && Math.abs(value) > 0.000001 ? Math.abs(value) : 1;
}

function renderedLocalHeight(entry) {
  for (const value of [entry.sourceImage?.offsetHeight, entry.sourceImage?.clientHeight, entry.node?.offsetHeight]) {
    const height = Number(value);
    if (Number.isFinite(height) && height > 0) return height;
  }
  const authoredHeight = Number(entry.part?.height);
  if (Number.isFinite(authoredHeight) && authoredHeight > 0) return authoredHeight;
  const naturalWidth = Number(entry.sourceImage?.naturalWidth);
  const naturalHeight = Number(entry.sourceImage?.naturalHeight);
  const authoredWidth = Number(entry.part?.width);
  if (
    Number.isFinite(naturalWidth) && naturalWidth > 0
    && Number.isFinite(naturalHeight) && naturalHeight > 0
    && Number.isFinite(authoredWidth) && authoredWidth > 0
  ) {
    return authoredWidth * (naturalHeight / naturalWidth);
  }
  return 0;
}

function rootToTipLength(entry) {
  const height = renderedLocalHeight(entry);
  if (!(height > 0)) return 0;
  const match = /(?:^|\s)(-?[\d.]+)%\s*$/.exec(String(entry.part?.transformOrigin ?? ''));
  const yFraction = match ? Math.min(1, Math.max(0, Number(match[1]) / 100)) : null;
  if (entry.definition.rootEdge === 'bottom') return height * (yFraction ?? 1);
  return height * (1 - (yFraction ?? 0));
}

function endpointTranslation(angleDeg, sourceEntry, terminalPart) {
  const length = rootToTipLength(sourceEntry);
  if (!(length > 0)) return { x: 0, y: 0 };
  const radians = (angleDeg * Math.PI) / 180;
  const sourceScaleX = scaleAxis(sourceEntry.part, 'x');
  const sourceScaleY = scaleAxis(sourceEntry.part, 'y');
  const terminalScaleX = scaleAxis(terminalPart, 'x');
  const terminalScaleY = scaleAxis(terminalPart, 'y');
  return {
    x: stableNumber((-Math.sin(radians) * length * sourceScaleX) / terminalScaleX),
    y: stableNumber(((Math.cos(radians) - 1) * length * sourceScaleY) / terminalScaleY),
  };
}

function physicalMultiplier(multipliers, physicalIndex, rootEdge) {
  if (rootEdge === 'bottom') {
    return multipliers[multipliers.length - 1 - physicalIndex] ?? 0;
  }
  return multipliers[physicalIndex] ?? 0;
}

/**
 * Adds root-to-tip deformation to the head flower and neck lanyard while keeping
 * the name-tag plate rigid. Hair idle remains owned by HairWarpSimplePngRenderer;
 * accessories intentionally have no time-based idle component.
 */
export class AccessoryWarpSimplePngRenderer extends HairWarpSimplePngRenderer {
  #document;
  #parts = new Map();
  #entries = new Map();
  #terminalEntries = new Map();
  #secondaryEnabled = true;
  #tuning;

  constructor({
    documentRef = globalThis.document,
    accessoryWarpTuning = null,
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
    this.#tuning = normalizeTuning(createDefaultTuning(), accessoryWarpTuning ?? {});
  }

  mount(options) {
    super.mount(options);
    this.#parts = new Map((options?.model?.layout?.parts ?? []).map((part) => [part.id, part]));
    this.#secondaryEnabled = this.getSecondaryMotionTuning().enabled;
    this.#rebuildAccessoryMotion();
    if (this.#shouldRun()) this.#applyCurrentBend(); else this.#resetAccessoryMotion();
    return this;
  }

  applyState(state) {
    super.applyState(state);
  }

  setSecondaryMotionTuning(patch = {}) {
    const result = super.setSecondaryMotionTuning(patch);
    this.#secondaryEnabled = result.enabled;
    if (!this.#shouldRun()) this.#resetAccessoryMotion();
    return result;
  }

  resetSecondaryMotionTuning() {
    const result = super.resetSecondaryMotionTuning();
    this.#secondaryEnabled = result.enabled;
    if (!this.#shouldRun()) this.#resetAccessoryMotion();
    return result;
  }

  setPartOscillationEnabled(enabled) {
    const result = super.setPartOscillationEnabled(enabled);
    if (!this.#shouldRun()) this.#resetAccessoryMotion();
    return result;
  }

  getAccessoryWarpTuning() {
    return cloneTuning(this.#tuning);
  }

  setAccessoryWarpTuning(patch = {}) {
    const previousPointCount = this.#tuning.pointCount;
    const previousOverlapPx = this.#tuning.overlapPx;
    const next = normalizeTuning(this.#tuning, patch);
    this.#tuning = next;

    if (this.getOutputElement()) {
      if (previousPointCount !== next.pointCount) {
        this.#rebuildAccessoryMotion();
      } else if (previousOverlapPx !== next.overlapPx) {
        this.#applySliceClipPaths();
      }
      if (this.#shouldRun()) this.#applyCurrentBend();
    }
    return this.getAccessoryWarpTuning();
  }

  resetAccessoryWarpTuning() {
    this.#tuning = createDefaultTuning();
    if (this.getOutputElement()) {
      this.#rebuildAccessoryMotion();
      if (this.#shouldRun()) this.#applyCurrentBend();
    }
    return this.getAccessoryWarpTuning();
  }

  destroy() {
    this.#restoreAccessoryMotion();
    this.#parts.clear();
    this.#entries.clear();
    this.#terminalEntries.clear();
    super.destroy();
  }

  // See EarPivotIdleSimplePngRenderer's identical pattern: the flower's
  // root-to-tip warp must keep working whenever PartOscillationSimplePngRenderer
  // is self-driving the flower's rotation (secondary motion off), not only
  // while SecondaryMotion's own RAF tick is the one producing it.
  #shouldRun() {
    return (this.#entries.size > 0 || this.#terminalEntries.size > 0)
      && (this.#secondaryEnabled || this.isPartOscillationRunning());
  }

  // Overridden hook from SecondaryMotionSimplePngRenderer (via
  // PartOscillationSimplePngRenderer): called synchronously once per RAF
  // tick, after every group's nodes (flower, lanyard, name_tag, ...) have
  // all received this frame's offset. The warp intentionally does NOT use
  // the per-node `applySecondaryNodeOffset` hook here: its computation reads
  // lanyard's rotation to derive the name-tag terminal's, and those two
  // parts are written by two separate per-node calls within the same tick,
  // so recomputing mid-tick would mix this frame's value for one with the
  // previous frame's (already-zeroed) value for the other.
  onSecondaryMotionFrameComplete(elapsedMs) {
    super.onSecondaryMotionFrameComplete(elapsedMs);
    if (this.#shouldRun()) this.#applyCurrentBend();
  }

  // Overridden hook from PartOscillationSimplePngRenderer's own fallback RAF
  // loop (active only while secondary motion is not running): mirrors the
  // hook above so the warp keeps recomputing synchronously, once per tick,
  // from whichever of the two producer loops is currently driving the
  // flower's rotation.
  onOwnOscillationFrameComplete(elapsedMs) {
    super.onOwnOscillationFrameComplete(elapsedMs);
    if (this.#shouldRun()) this.#applyCurrentBend();
  }

  #rebuildAccessoryMotion() {
    this.#restoreAccessoryMotion();
    const root = this.getOutputElement();
    const segmentCount = this.#tuning.pointCount - 1;

    for (const [partId, definition] of Object.entries(ACCESSORY_PARTS)) {
      const node = findPart(root, partId);
      const sourceImage = findSourceImage(node);
      const part = this.#parts.get(partId);
      const renderType = part?.renderType ?? (part?.asset ? 'image' : 'group');
      if (!node || !sourceImage || !part || renderType !== 'image') continue;

      const entry = {
        partId,
        part,
        node,
        sourceImage,
        slices: [],
        definition,
        originalVisibility: sourceImage.style.visibility ?? '',
        originalNodeTransformOrigin: node.style.transformOrigin ?? '',
      };
      sourceImage.style.visibility = 'hidden';
      sourceImage.dataset.accessoryWarpSource = 'true';

      for (let index = 0; index < segmentCount; index += 1) {
        const slice = this.#document.createElement('div');
        slice.dataset.accessoryWarpPart = partId;
        slice.dataset.accessoryWarpSegment = String(index);
        Object.assign(slice.style, {
          position: 'absolute',
          left: '0',
          top: '0',
          width: '100%',
          clipPath: verticalSegmentClipPath(index, segmentCount, this.#tuning.overlapPx),
          transformOrigin: definition.rootEdge === 'bottom'
            ? '50% 100%'
            : (part.transformOrigin ?? '50% 0%'),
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

    for (const [partId, definition] of Object.entries(TERMINAL_PARTS)) {
      const node = findPart(root, partId);
      const sourceImage = findSourceImage(node);
      const part = this.#parts.get(partId);
      const renderType = part?.renderType ?? (part?.asset ? 'image' : 'group');
      if (!node || !sourceImage || !part || renderType !== 'image') continue;

      const drawingOverlays = [...node.children]
        .filter((child) => /^name_tag_draw[1-9]\d*$/.test(child.dataset?.partId ?? ''));
      // Share the terminal source image's rotation pivot. Independently sized
      // drawings otherwise orbit around their own pivot and drift off the badge.
      // This wrapper receives the terminal transform; each drawing retains its
      // own authored x/y/width/scale inside it.
      const drawingRoot = drawingOverlays.length
        ? this.#document.createElement('div')
        : null;
      if (drawingRoot) {
        drawingRoot.dataset.accessoryWarpDrawingRoot = partId;
        Object.assign(drawingRoot.style, {
          position: 'absolute',
          left: '0',
          top: '0',
          width: '100%', // same computed width as source image, including intrinsic-size parts
          transformOrigin: definition.transformOrigin,
          pointerEvents: 'none',
        });
        for (const overlay of drawingOverlays) {
          node.removeChild(overlay);
          drawingRoot.appendChild(overlay);
        }
        node.appendChild(drawingRoot);
      }
      this.#terminalEntries.set(partId, {
        drawingRoot,
        drawingOverlays,
        partId,
        part,
        node,
        sourceImage,
        definition,
        originalRotate: sourceImage.style.rotate ?? '',
        originalTranslate: sourceImage.style.translate ?? '',
        originalTransformOrigin: sourceImage.style.transformOrigin ?? '',
      });
      sourceImage.dataset.accessoryWarpTerminal = 'true';
      sourceImage.style.transformOrigin = definition.transformOrigin;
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

  #applyCurrentBend() {
    let lanyardTipAngle = 0;
    let lanyardEntry = null;

    for (const [partId, entry] of this.#entries.entries()) {
      if (!entry.node.parentNode) continue;
      const multipliers = this.#tuning[entry.definition.tuningKey];
      const delayedRotation = parseRotation(entry.node.style.rotate);
      const translationBend = entry.definition.translationBendGainKey
        ? translationBendAngle(entry, this.#tuning[entry.definition.translationBendGainKey])
        : 0;
      const baseAngle = delayedRotation + translationBend;
      const keepParentRotation = partId === 'lanyard';

      if (!keepParentRotation) entry.node.style.rotate = '0deg';
      entry.slices.forEach((slice, index) => {
        const multiplier = physicalMultiplier(
          multipliers,
          index,
          entry.definition.rootEdge,
        );
        const renderedMultiplier = keepParentRotation ? multiplier - 1 : multiplier;
        slice.style.transform = `rotate(${stableNumber(baseAngle * renderedMultiplier)}deg)`;
      });

      if (partId === 'lanyard') {
        lanyardEntry = entry;
        lanyardTipAngle = stableNumber(delayedRotation * (multipliers.at(-1) ?? 0));
      }
    }

    for (const entry of this.#terminalEntries.values()) {
      if (!entry.node.parentNode) continue;
      const delayedRotation = parseRotation(entry.node.style.rotate);
      const multiplier = this.#tuning[entry.definition.tuningKey];
      entry.node.style.rotate = '0deg';
      entry.sourceImage.style.rotate = `${stableNumber(delayedRotation * multiplier)}deg`;

      const sourceEntry = this.#entries.get(entry.definition.sourcePartId) ?? lanyardEntry;
      const offset = sourceEntry
        ? endpointTranslation(lanyardTipAngle, sourceEntry, entry.part)
        : { x: 0, y: 0 };
      entry.sourceImage.style.translate = `${offset.x}px ${offset.y}px`;
      if (entry.drawingRoot) {
        entry.drawingRoot.style.rotate = entry.sourceImage.style.rotate;
        entry.drawingRoot.style.translate = entry.sourceImage.style.translate;
      }
    }
  }

  #resetAccessoryMotion() {
    for (const entry of this.#entries.values()) {
      for (const slice of entry.slices) slice.style.transform = 'rotate(0deg)';
    }
    for (const entry of this.#terminalEntries.values()) {
      entry.sourceImage.style.rotate = entry.originalRotate;
      entry.sourceImage.style.translate = entry.originalTranslate;
      if (entry.drawingRoot) {
        entry.drawingRoot.style.rotate = '';
        entry.drawingRoot.style.translate = '';
      }
    }
  }

  #restoreAccessoryMotion() {
    for (const entry of this.#entries.values()) {
      for (const slice of entry.slices) {
        if (slice.parentNode) slice.parentNode.removeChild(slice);
      }
      entry.sourceImage.style.visibility = entry.originalVisibility;
      entry.node.style.transformOrigin = entry.originalNodeTransformOrigin;
      delete entry.sourceImage.dataset.accessoryWarpSource;
    }
    this.#entries.clear();

    for (const entry of this.#terminalEntries.values()) {
      entry.sourceImage.style.rotate = entry.originalRotate;
      entry.sourceImage.style.translate = entry.originalTranslate;
      entry.sourceImage.style.transformOrigin = entry.originalTransformOrigin;
      if (entry.drawingRoot) {
        for (const overlay of entry.drawingOverlays) {
          entry.drawingRoot.removeChild(overlay);
          entry.node.appendChild(overlay);
        }
        entry.node.removeChild(entry.drawingRoot);
      }
      delete entry.sourceImage.dataset.accessoryWarpTerminal;
    }
    this.#terminalEntries.clear();
  }
}

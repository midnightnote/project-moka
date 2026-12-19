import { resolveAvatarAssetUrl } from '../asset-url.js';
import { sortPartsParentFirst, validateSimplePngLayout } from '../layout.js';
import { createMouthGeometry } from '../mouth-geometry.js';

const BLINK_PARTS = Object.freeze({
  left: Object.freeze({
    sclera: 'eye_l_sclera',
    iris: 'eye_l_iris',
    upperLid: 'eye_l_upper_lid',
    lowerLid: 'eye_l_lower_lid',
  }),
  right: Object.freeze({
    sclera: 'eye_r_sclera',
    iris: 'eye_r_iris',
    upperLid: 'eye_r_upper_lid',
    lowerLid: 'eye_r_lower_lid',
  }),
});

const UPPER_LID_SIDE = Object.freeze({
  eye_l_upper_lid: 'left',
  eye_r_upper_lid: 'right',
});

const DEFAULT_BLINK_TRANSITION_MS = 90;
const DEFAULT_LID_WARP_POINT_COUNT = 17;
const DEFAULT_LID_WARP_OVERLAP_PX = 5;
const DEFAULT_LID_WARP_CLOSED_SCALE_Y = 0.6;
const DEFAULT_LID_WARP_CLOSED_ANGLES = Object.freeze([16, 6, -6, -16]);
const MAX_LID_WARP_POINT_COUNT = 17;
const DEFAULT_MOUTH_EXPRESSION = Object.freeze({ curveScale: 1, widthScale: 1 });
let mouthClipSequence = 0;

function px(value) {
  return `${value}px`;
}

function positiveDimension(value, label) {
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

function finiteNumber(value, label) {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be a finite number`);
  return value;
}

function normalizeClosedScaleY(value) {
  const scaleY = Number(value);
  if (!Number.isFinite(scaleY) || scaleY <= 0 || scaleY > 1) {
    throw new TypeError('blinkWarp.closedScaleY must be greater than 0 and at most 1');
  }
  return scaleY;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function baseTransform(part) {
  return `translate(${px(part.x)}, ${px(part.y)}) rotate(${part.rotation}deg) scale(${part.scale.x}, ${part.scale.y})`;
}

function poseTransform(part, {
  x = 0,
  y = 0,
  rotation = 0,
  scaleX = 1,
  scaleY = 1,
} = {}) {
  return `translate(${px(part.x)}, ${px(part.y)}) translate(${px(x)}, ${px(y)}) rotate(${rotation}deg) rotate(${part.rotation}deg) scale(${part.scale.x * scaleX}, ${part.scale.y * scaleY})`;
}

function setSize(node, part) {
  if (part.width != null) node.style.width = px(part.width);
  if (part.height != null) node.style.height = px(part.height);
}

function normalizeLidWarpPointCount(value) {
  const pointCount = Number(value);
  if (!Number.isInteger(pointCount) || pointCount < 3 || pointCount > MAX_LID_WARP_POINT_COUNT || pointCount % 2 === 0) {
    throw new TypeError(`blinkWarp.pointCount must be an odd integer between 3 and ${MAX_LID_WARP_POINT_COUNT}`);
  }
  return pointCount;
}

function normalizeAngleArray(values, expectedLength, label) {
  if (!Array.isArray(values) || values.length !== expectedLength) {
    throw new TypeError(`${label} must contain exactly ${expectedLength} angles`);
  }
  return values.map((value, index) => finiteNumber(Number(value), `${label}[${index}]`));
}

function stableNumber(value) {
  return Number(value.toFixed(6));
}

function resampleAngles(values, targetLength) {
  if (!Array.isArray(values) || values.length === 0) return Array(targetLength).fill(0);
  if (values.length === targetLength) return [...values];
  if (targetLength === 1) return [values[Math.floor(values.length / 2)]];
  if (values.length === 1) return Array(targetLength).fill(values[0]);

  return Array.from({ length: targetLength }, (_unused, index) => {
    const position = index * (values.length - 1) / (targetLength - 1);
    const lowerIndex = Math.floor(position);
    const upperIndex = Math.min(values.length - 1, Math.ceil(position));
    if (lowerIndex === upperIndex) return values[lowerIndex];
    const ratio = position - lowerIndex;
    return stableNumber(values[lowerIndex] + ((values[upperIndex] - values[lowerIndex]) * ratio));
  });
}

function defaultClosedAngles(segmentCount) {
  return resampleAngles(DEFAULT_LID_WARP_CLOSED_ANGLES, segmentCount);
}

function createDefaultBlinkWarpTuning() {
  const segmentCount = DEFAULT_LID_WARP_POINT_COUNT - 1;
  return {
    pointCount: DEFAULT_LID_WARP_POINT_COUNT,
    overlapPx: DEFAULT_LID_WARP_OVERLAP_PX,
    closedScaleY: DEFAULT_LID_WARP_CLOSED_SCALE_Y,
    leftClosedAngles: defaultClosedAngles(segmentCount),
    rightClosedAngles: defaultClosedAngles(segmentCount),
  };
}

function normalizeBlinkWarpTuning(current, patch = {}) {
  if (!patch || typeof patch !== 'object') throw new TypeError('blinkWarpTuning must be an object');
  const base = current ?? createDefaultBlinkWarpTuning();
  const pointCount = patch.pointCount == null
    ? base.pointCount
    : normalizeLidWarpPointCount(patch.pointCount);
  const segmentCount = pointCount - 1;
  const pointCountChanged = pointCount !== base.pointCount;
  const overlapPx = patch.overlapPx == null
    ? base.overlapPx
    : nonNegativeFinite(Number(patch.overlapPx), 'blinkWarp.overlapPx');
  const closedScaleY = patch.closedScaleY == null
    ? base.closedScaleY
    : normalizeClosedScaleY(patch.closedScaleY);

  const leftBase = pointCountChanged
    ? resampleAngles(base.leftClosedAngles, segmentCount)
    : [...base.leftClosedAngles];
  const rightBase = pointCountChanged
    ? resampleAngles(base.rightClosedAngles, segmentCount)
    : [...base.rightClosedAngles];

  return {
    pointCount,
    overlapPx,
    closedScaleY,
    leftClosedAngles: patch.leftClosedAngles == null
      ? leftBase
      : normalizeAngleArray(patch.leftClosedAngles, segmentCount, 'blinkWarp.leftClosedAngles'),
    rightClosedAngles: patch.rightClosedAngles == null
      ? rightBase
      : normalizeAngleArray(patch.rightClosedAngles, segmentCount, 'blinkWarp.rightClosedAngles'),
  };
}

function percent(value) {
  return Number(value.toFixed(4));
}

function insetWithOverlap(basePercent, overlapPx, isOuterEdge) {
  const normalizedPercent = percent(basePercent);
  if (isOuterEdge || overlapPx <= 0) return `${normalizedPercent}%`;
  return `calc(${normalizedPercent}% - ${stableNumber(overlapPx)}px)`;
}

function segmentClipPath(index, segmentCount, overlapPx = 0) {
  const startPercent = (index / segmentCount) * 100;
  const endPercent = ((index + 1) / segmentCount) * 100;
  const leftInset = insetWithOverlap(startPercent, overlapPx, index === 0);
  const rightInset = insetWithOverlap(100 - endPercent, overlapPx, index === segmentCount - 1);
  return `inset(0 ${rightInset} 0 ${leftInset})`;
}

function configureImage(image, part) {
  image.src = resolveAvatarAssetUrl(part.asset);
  image.alt = '';
  image.draggable = false;
  image.style.display = 'block';
  image.style.userSelect = 'none';
  image.style.pointerEvents = 'none';
  if (part.width != null) image.style.width = '100%';
  if (part.height != null) image.style.height = '100%';
}

export class SimplePngRenderer {
  #document;
  #host = null;
  #root = null;
  #layout = null;
  #modelSize = null;
  #nodes = new Map();
  #parts = new Map();
  #baseTransforms = new Map();
  #lastState = null;
  #mouthElements = null;
  #mouthExpression = { ...DEFAULT_MOUTH_EXPRESSION };
  #blinkTransitionMs;
  #blinkTuningOverrides = {
    leftClosedOffsetY: null,
    rightClosedOffsetY: null,
  };
  #blinkTuning = {
    leftClosedOffsetY: null,
    rightClosedOffsetY: null,
  };
  #blinkWarpTuning;
  #lidSourceImages = new Map();
  #lidSlices = new Map();

  constructor({
    documentRef = globalThis.document,
    blinkTransitionMs = DEFAULT_BLINK_TRANSITION_MS,
    blinkTuning = null,
    blinkWarpTuning = null,
  } = {}) {
    if (!documentRef) throw new Error('SimplePngRenderer requires a DOM document');
    this.#document = documentRef;
    this.#blinkTransitionMs = nonNegativeFinite(blinkTransitionMs, 'blinkTransitionMs');
    if (blinkTuning) this.#assignBlinkTuningOverrides(blinkTuning);
    this.#blinkWarpTuning = normalizeBlinkWarpTuning(createDefaultBlinkWarpTuning(), blinkWarpTuning ?? {});
  }

  mount({ container, model }) {
    if (!container || typeof container.appendChild !== 'function') {
      throw new TypeError('container must be a DOM-like element');
    }
    if (this.#root) throw new Error('SimplePngRenderer is already mounted');
    if (!model || typeof model !== 'object') {
      throw new TypeError('SimplePngRenderer model must be an object');
    }

    const width = positiveDimension(model.width, 'model.width');
    const height = positiveDimension(model.height, 'model.height');
    this.#layout = validateSimplePngLayout(model.layout);
    this.#modelSize = { width, height };
    this.#host = container;
    this.#root = this.#document.createElement('div');
    this.#root.className = 'moup-aituber-simple-png';
    this.#root.dataset.renderer = 'simple-png';
    Object.assign(this.#root.style, {
      position: 'relative',
      width: px(width),
      height: px(height),
      overflow: 'visible',
      pointerEvents: 'none',
    });

    const parts = sortPartsParentFirst(this.#layout.parts);
    const authoringOnlyParts = new Set();
    for (const part of parts) {
      if (part.authoringOnly || (part.parentId && authoringOnlyParts.has(part.parentId))) {
        authoringOnlyParts.add(part.id);
        continue;
      }
      this.#mountPart(part);
    }
    this.#rebuildUpperLidSlices();
    this.#resolveBlinkTuning();
    this.#applyBlinkTransitionStyles();
    this.#host.appendChild(this.#root);
  }

  #mountPart(part) {
    const node = this.#document.createElement('div');
    node.dataset.partId = part.id;
    node.style.position = 'absolute';
    node.style.left = '0';
    node.style.top = '0';
    node.style.zIndex = String(part.zIndex);
    node.style.transformOrigin = part.transformOrigin;
    node.style.transform = baseTransform(part);
    setSize(node, part);

    if (part.renderType === 'group') {
      // Absolutely positioned children do not contribute to a group's used size.
      // A transformed 0x0 positioned ancestor can be culled by WebKit, so create a
      // non-zero padding box for painting/containing-block purposes. Keep the content
      // box at the authored size and use it as the transform reference box so
      // percentage transform-origin values retain their pre-fix pivot semantics.
      node.style.boxSizing = 'content-box';
      node.style.transformBox = 'content-box';
      if (part.width == null) {
        node.style.width = '0px';
        node.style.paddingRight = px(this.#modelSize.width);
      }
      if (part.height == null) {
        node.style.height = '0px';
        node.style.paddingBottom = px(this.#modelSize.height);
      }
      node.style.overflow = 'visible';
    }

    if (part.renderType === 'image') {
      const image = this.#document.createElement('img');
      configureImage(image, part);
      const side = UPPER_LID_SIDE[part.id];
      if (side) {
        // Keep one hidden source image in normal flow so the part retains its natural
        // rendered height. Visible slices are absolutely positioned siblings and use
        // ordinary clip/rotate transforms rather than mesh vertices.
        image.style.visibility = 'hidden';
        image.dataset.lidWarpSource = side;
        this.#lidSourceImages.set(side, image);
      }
      node.appendChild(image);
    } else if (part.renderType === 'mouth') {
      node.appendChild(this.#createMouthSvg(part));
    }

    const parentNode = part.parentId ? this.#nodes.get(part.parentId) : this.#root;
    parentNode.appendChild(node);
    this.#nodes.set(part.id, node);
    this.#parts.set(part.id, part);
    this.#baseTransforms.set(part.id, baseTransform(part));
  }

  #createMouthSvg(part) {
    const svg = this.#document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg.style.overflow = 'visible';

    mouthClipSequence += 1;
    const clipId = `moup-mouth-clip-${mouthClipSequence}`;
    const defs = this.#document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const clipPath = this.#document.createElementNS('http://www.w3.org/2000/svg', 'clipPath');
    clipPath.setAttribute('id', clipId);
    const clipShape = this.#document.createElementNS('http://www.w3.org/2000/svg', 'path');
    clipShape.dataset.mouthClip = 'true';
    clipPath.appendChild(clipShape);
    defs.appendChild(clipPath);

    const fill = this.#document.createElementNS('http://www.w3.org/2000/svg', 'path');
    fill.setAttribute('fill', part.fill ?? '#5a2a32');
    fill.dataset.mouthFill = 'true';

    const tongue = this.#document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
    tongue.setAttribute('fill', part.tongueFill ?? '#ef8898');
    tongue.setAttribute('clip-path', `url(#${clipId})`);
    tongue.dataset.mouthTongue = 'true';

    const upperOutline = this.#document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const lowerOutline = this.#document.createElementNS('http://www.w3.org/2000/svg', 'path');
    for (const outline of [upperOutline, lowerOutline]) {
      outline.setAttribute('fill', 'none');
      outline.setAttribute('stroke', part.mouthStroke ?? '#2d2430');
      outline.setAttribute('stroke-width', String(part.mouthStrokeWidth ?? 5));
      outline.setAttribute('stroke-linecap', 'round');
      outline.setAttribute('stroke-linejoin', 'round');
    }
    upperOutline.dataset.mouthUpperArc = 'true';
    lowerOutline.dataset.mouthLowerArc = 'true';

    svg.appendChild(defs);
    svg.appendChild(fill);
    svg.appendChild(tongue);
    svg.appendChild(upperOutline);
    svg.appendChild(lowerOutline);
    this.#mouthElements = {
      clipShape,
      fill,
      tongue,
      upperOutline,
      lowerOutline,
    };
    this.#applyMouthGeometry(0, part);
    return svg;
  }

  #applyMouthGeometry(mouthOpen, part = this.#parts.get('mouth')) {
    if (!this.#mouthElements || !part) return;
    const geometry = createMouthGeometry(part, mouthOpen, this.#mouthExpression);
    const {
      clipShape,
      fill,
      tongue,
      upperOutline,
      lowerOutline,
    } = this.#mouthElements;

    clipShape.setAttribute('d', geometry.fillPath);
    fill.setAttribute('d', geometry.fillPath);
    fill.style.opacity = String(geometry.fillOpacity);
    upperOutline.setAttribute('d', geometry.upperPath);
    lowerOutline.setAttribute('d', geometry.lowerPath);
    lowerOutline.style.opacity = String(geometry.lowerOutlineOpacity);
    tongue.setAttribute('cx', String(geometry.tongue.cx));
    tongue.setAttribute('cy', String(geometry.tongue.cy));
    tongue.setAttribute('rx', String(geometry.tongue.rx));
    tongue.setAttribute('ry', String(geometry.tongue.ry));
    tongue.style.opacity = String(geometry.tongueOpacity);
  }

  #clearUpperLidSlices(side) {
    for (const slice of this.#lidSlices.get(side) ?? []) {
      if (slice.parentNode) slice.parentNode.removeChild(slice);
    }
    this.#lidSlices.set(side, []);
  }

  #rebuildUpperLidSlices(sideFilter = null) {
    const segmentCount = this.#blinkWarpTuning.pointCount - 1;
    for (const [side, ids] of Object.entries(BLINK_PARTS)) {
      if (sideFilter && side !== sideFilter) continue;
      this.#clearUpperLidSlices(side);
      const upperLid = this.#nodes.get(ids.upperLid);
      const upperPart = this.#parts.get(ids.upperLid);
      if (!upperLid || !upperPart || !this.#lidSourceImages.get(side)) continue;

      const slices = [];
      for (let index = 0; index < segmentCount; index += 1) {
        const slice = this.#document.createElement('div');
        slice.dataset.partId = `${ids.upperLid}__slice_${index}`;
        slice.dataset.lidWarpSide = side;
        slice.dataset.lidWarpSegment = String(index);
        Object.assign(slice.style, {
          position: 'absolute',
          left: '0',
          top: '0',
          width: '100%',
          clipPath: segmentClipPath(index, segmentCount, 0),
          transformOrigin: '50% 50%',
          transform: 'rotate(0deg)',
          pointerEvents: 'none',
        });

        const image = this.#document.createElement('img');
        configureImage(image, upperPart);
        slice.appendChild(image);
        upperLid.appendChild(slice);
        slices.push(slice);
      }
      this.#lidSlices.set(side, slices);
    }
  }

  #deriveClosedOffset(side) {
    const ids = BLINK_PARTS[side];
    const upper = this.#parts.get(ids.upperLid);
    const lower = this.#parts.get(ids.lowerLid);
    if (!upper || !lower) return 0;
    return Math.max(0, lower.y - upper.y);
  }

  #resolveBlinkTuning() {
    this.#blinkTuning.leftClosedOffsetY = this.#blinkTuningOverrides.leftClosedOffsetY
      ?? this.#deriveClosedOffset('left');
    this.#blinkTuning.rightClosedOffsetY = this.#blinkTuningOverrides.rightClosedOffsetY
      ?? this.#deriveClosedOffset('right');
  }

  #assignBlinkTuningOverrides(patch) {
    if (!patch || typeof patch !== 'object') throw new TypeError('blinkTuning must be an object');
    for (const key of ['leftClosedOffsetY', 'rightClosedOffsetY']) {
      if (patch[key] == null) continue;
      this.#blinkTuningOverrides[key] = nonNegativeFinite(patch[key], `blinkTuning.${key}`);
    }
  }

  #applyBlinkTransitionStyles() {
    const duration = `${this.#blinkTransitionMs}ms`;
    for (const [side, ids] of Object.entries(BLINK_PARTS)) {
      for (const id of [ids.sclera, ids.iris]) {
        const node = this.#nodes.get(id);
        if (!node) continue;
        node.style.transitionProperty = 'clip-path';
        node.style.transitionDuration = duration;
        node.style.transitionTimingFunction = 'ease-in-out';
      }
      const upperLid = this.#nodes.get(ids.upperLid);
      if (upperLid) {
        upperLid.style.transitionProperty = 'transform';
        upperLid.style.transitionDuration = duration;
        upperLid.style.transitionTimingFunction = 'ease-in-out';
      }
      for (const slice of this.#lidSlices.get(side) ?? []) {
        slice.style.transitionProperty = 'transform, clip-path';
        slice.style.transitionDuration = duration;
        slice.style.transitionTimingFunction = 'ease-in-out';
      }
    }
  }

  #applyBlink(blinkValue) {
    const blink = clamp(Number.isFinite(blinkValue) ? blinkValue : 0, 0, 1);
    const clipPercent = Number((blink * 100).toFixed(3));
    const segmentCount = this.#blinkWarpTuning.pointCount - 1;
    const activeOverlapPx = stableNumber(this.#blinkWarpTuning.overlapPx * blink);

    for (const [side, ids] of Object.entries(BLINK_PARTS)) {
      for (const id of [ids.sclera, ids.iris]) {
        const node = this.#nodes.get(id);
        if (node) node.style.clipPath = `inset(${clipPercent}% 0 0 0)`;
      }

      const upperLid = this.#nodes.get(ids.upperLid);
      const upperPart = this.#parts.get(ids.upperLid);
      if (!upperLid || !upperPart) continue;
      const closedOffsetY = side === 'left'
        ? this.#blinkTuning.leftClosedOffsetY
        : this.#blinkTuning.rightClosedOffsetY;
      const scaleY = stableNumber(
        1 + ((this.#blinkWarpTuning.closedScaleY - 1) * blink),
      );
      upperLid.style.transform = poseTransform(upperPart, {
        y: closedOffsetY * blink,
        scaleY,
      });

      const closedAngles = side === 'left'
        ? this.#blinkWarpTuning.leftClosedAngles
        : this.#blinkWarpTuning.rightClosedAngles;
      for (const [index, slice] of (this.#lidSlices.get(side) ?? []).entries()) {
        const angle = closedAngles[index] ?? 0;
        slice.style.clipPath = segmentClipPath(index, segmentCount, activeOverlapPx);
        slice.style.transform = `rotate(${stableNumber(angle * blink)}deg)`;
      }
    }

    this.#root.dataset.blink = String(blink);
  }

  applyState(state) {
    if (!this.#root) throw new Error('SimplePngRenderer is not mounted');
    this.#root.dataset.emotion = state.emotion;
    this.#root.dataset.speaking = String(state.speaking);

    const head = this.#nodes.get('head_root');
    const headPart = this.#parts.get('head_root');
    if (head && headPart) {
      head.style.transform = poseTransform(headPart, {
        x: state.headX * this.#modelSize.width,
        y: state.headY * this.#modelSize.height,
        rotation: state.headRotation,
      });
    }

    const body = this.#nodes.get('body_root');
    const bodyPart = this.#parts.get('body_root');
    if (body && bodyPart) {
      body.style.transform = poseTransform(bodyPart, { rotation: state.bodyRotation });
    }

    const mouth = this.#nodes.get('mouth');
    if (mouth) {
      mouth.style.transform = this.#baseTransforms.get('mouth');
      this.#applyMouthGeometry(state.mouthOpen, this.#parts.get('mouth'));
    }

    this.#applyBlink(state.blink);
    this.#lastState = state;
  }

  setMouthExpression(patch = {}) {
    if (!patch || typeof patch !== 'object') {
      throw new TypeError('mouthExpression must be an object');
    }
    const next = { ...this.#mouthExpression };
    if (patch.curveScale != null) {
      next.curveScale = clamp(
        finiteNumber(Number(patch.curveScale), 'mouthExpression.curveScale'),
        -2,
        2,
      );
    }
    if (patch.widthScale != null) {
      next.widthScale = clamp(
        finiteNumber(Number(patch.widthScale), 'mouthExpression.widthScale'),
        0.5,
        1.5,
      );
    }
    this.#mouthExpression = next;
    if (this.#root && this.#lastState) {
      this.#applyMouthGeometry(this.#lastState.mouthOpen, this.#parts.get('mouth'));
    }
    return this.getMouthExpression();
  }

  getMouthExpression() {
    return Object.freeze({ ...this.#mouthExpression });
  }

  resetMouthExpression() {
    this.#mouthExpression = { ...DEFAULT_MOUTH_EXPRESSION };
    if (this.#root && this.#lastState) {
      this.#applyMouthGeometry(this.#lastState.mouthOpen, this.#parts.get('mouth'));
    }
    return this.getMouthExpression();
  }

  setBlinkTuning(patch) {
    this.#assignBlinkTuningOverrides(patch);
    this.#resolveBlinkTuning();
    if (this.#root && this.#lastState) this.#applyBlink(this.#lastState.blink);
    return this.getBlinkTuning();
  }

  getBlinkTuning() {
    return Object.freeze({
      leftClosedOffsetY: this.#blinkTuning.leftClosedOffsetY,
      rightClosedOffsetY: this.#blinkTuning.rightClosedOffsetY,
      transitionMs: this.#blinkTransitionMs,
    });
  }

  setBlinkWarpTuning(patch) {
    const previousPointCount = this.#blinkWarpTuning.pointCount;
    this.#blinkWarpTuning = normalizeBlinkWarpTuning(this.#blinkWarpTuning, patch);
    if (this.#root && previousPointCount !== this.#blinkWarpTuning.pointCount) {
      this.#rebuildUpperLidSlices();
      this.#applyBlinkTransitionStyles();
    }
    if (this.#root && this.#lastState) this.#applyBlink(this.#lastState.blink);
    return this.getBlinkWarpTuning();
  }

  getBlinkWarpTuning() {
    return Object.freeze({
      pointCount: this.#blinkWarpTuning.pointCount,
      overlapPx: this.#blinkWarpTuning.overlapPx,
      closedScaleY: this.#blinkWarpTuning.closedScaleY,
      leftClosedAngles: Object.freeze([...this.#blinkWarpTuning.leftClosedAngles]),
      rightClosedAngles: Object.freeze([...this.#blinkWarpTuning.rightClosedAngles]),
    });
  }

  resetBlinkWarpTuning() {
    this.#blinkWarpTuning = createDefaultBlinkWarpTuning();
    if (this.#root) {
      this.#rebuildUpperLidSlices();
      this.#applyBlinkTransitionStyles();
      if (this.#lastState) this.#applyBlink(this.#lastState.blink);
    }
    return this.getBlinkWarpTuning();
  }

  setBlinkTransitionMs(value) {
    this.#blinkTransitionMs = nonNegativeFinite(value, 'blinkTransitionMs');
    if (this.#root) this.#applyBlinkTransitionStyles();
    return this.#blinkTransitionMs;
  }

  getOutputElement() {
    return this.#root;
  }

  destroy() {
    if (this.#root?.parentNode) this.#root.parentNode.removeChild(this.#root);
    this.#host = null;
    this.#root = null;
    this.#layout = null;
    this.#modelSize = null;
    this.#lastState = null;
    this.#mouthElements = null;
    this.#mouthExpression = { ...DEFAULT_MOUTH_EXPRESSION };
    this.#blinkTuning.leftClosedOffsetY = null;
    this.#blinkTuning.rightClosedOffsetY = null;
    this.#lidSourceImages.clear();
    this.#lidSlices.clear();
    this.#nodes.clear();
    this.#parts.clear();
    this.#baseTransforms.clear();
  }
}

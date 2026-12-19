import { validateSimplePngLayout } from '../layout.js';
import { SimplePngRenderer as BaseSimplePngRenderer } from './SimplePngRenderer.js';

const EYE_PARTS = Object.freeze({
  left: Object.freeze({ sclera: 'eye_l_sclera', iris: 'eye_l_iris' }),
  right: Object.freeze({ sclera: 'eye_r_sclera', iris: 'eye_r_iris' }),
});
const IRIS_PART_IDS = Object.freeze(Object.values(EYE_PARTS).map(({ iris }) => iris));
const DEFAULT_GAZE_MAX_X_PX = 5;
// Default vertical travel is symmetric. Callers may still tune upward/downward
// limits independently when a character asset needs asymmetric eye motion.
const DEFAULT_GAZE_MAX_UP_Y_PX = 3;
const DEFAULT_GAZE_MAX_DOWN_Y_PX = 3;
const DEFAULT_GAZE_TRANSITION_MS = 140;
const SCLERA_ALPHA_THRESHOLD = 24;
const MASK_BOUNDS_PADDING_PX = 1;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function nonNegativeFinite(value, label) {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative finite number`);
  }
  return value;
}

function stableNumber(value) {
  return Number(value.toFixed(4));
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

function parseOriginToken(token, size, axis) {
  const normalized = String(token ?? '0').trim().toLowerCase();
  if (normalized.endsWith('%')) {
    const ratio = Number.parseFloat(normalized);
    return Number.isFinite(ratio) ? size * ratio / 100 : 0;
  }
  if (normalized.endsWith('px')) {
    const pixels = Number.parseFloat(normalized);
    return Number.isFinite(pixels) ? pixels : 0;
  }
  if (normalized === 'center') return size / 2;
  if ((axis === 'x' && normalized === 'right') || (axis === 'y' && normalized === 'bottom')) return size;
  if ((axis === 'x' && normalized === 'left') || (axis === 'y' && normalized === 'top')) return 0;
  const number = Number.parseFloat(normalized);
  return Number.isFinite(number) ? number : 0;
}

function resolveTransformOrigin(part, width, height) {
  const tokens = String(part.transformOrigin ?? '0 0').trim().split(/\s+/).filter(Boolean);
  const xToken = tokens[0] ?? '0';
  const yToken = tokens[1] ?? xToken;
  return {
    x: parseOriginToken(xToken, width, 'x'),
    y: parseOriginToken(yToken, height, 'y'),
  };
}

function resolveImageLocalSize(part, image) {
  const naturalWidth = Number(image?.naturalWidth);
  const naturalHeight = Number(image?.naturalHeight);
  const hasNaturalSize = naturalWidth > 0 && naturalHeight > 0;

  if (part.width != null && part.height != null) {
    return { width: part.width, height: part.height };
  }
  if (part.width != null && hasNaturalSize) {
    return { width: part.width, height: part.width * naturalHeight / naturalWidth };
  }
  if (part.height != null && hasNaturalSize) {
    return { width: part.height * naturalWidth / naturalHeight, height: part.height };
  }
  if (hasNaturalSize) {
    return { width: naturalWidth, height: naturalHeight };
  }
  return null;
}

function transformedBounds(part, { width, height }) {
  const origin = resolveTransformOrigin(part, width, height);
  const radians = part.rotation * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const points = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ].map(([x, y]) => {
    const scaledX = (x - origin.x) * part.scale.x;
    const scaledY = (y - origin.y) * part.scale.y;
    return {
      x: origin.x + part.x + (scaledX * cos) - (scaledY * sin),
      y: origin.y + part.y + (scaledX * sin) + (scaledY * cos),
    };
  });

  const minX = Math.min(...points.map(({ x }) => x));
  const maxX = Math.max(...points.map(({ x }) => x));
  const minY = Math.min(...points.map(({ y }) => y));
  const maxY = Math.max(...points.map(({ y }) => y));
  const left = Math.floor(minX - MASK_BOUNDS_PADDING_PX);
  const top = Math.floor(minY - MASK_BOUNDS_PADDING_PX);
  const right = Math.ceil(maxX + MASK_BOUNDS_PADDING_PX);
  const bottom = Math.ceil(maxY + MASK_BOUNDS_PADDING_PX);
  return {
    left,
    top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

function buildScleraMaskDataUrl(documentRef, image, part, localSize, bounds) {
  const canvas = documentRef?.createElement?.('canvas');
  if (!canvas || typeof canvas.getContext !== 'function' || typeof canvas.toDataURL !== 'function') return null;

  const dpr = clamp(finiteOr(Number(globalThis.devicePixelRatio), 1), 1, 3);
  canvas.width = Math.max(1, Math.ceil(bounds.width * dpr));
  canvas.height = Math.max(1, Math.ceil(bounds.height * dpr));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || typeof ctx.drawImage !== 'function' || typeof ctx.getImageData !== 'function') return null;

  const origin = resolveTransformOrigin(part, localSize.width, localSize.height);
  const radians = part.rotation * Math.PI / 180;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(dpr, dpr);
  ctx.translate(-bounds.left, -bounds.top);
  ctx.translate(part.x + origin.x, part.y + origin.y);
  ctx.rotate(radians);
  ctx.scale(part.scale.x, part.scale.y);
  ctx.translate(-origin.x, -origin.y);
  ctx.drawImage(image, 0, 0, localSize.width, localSize.height);

  // Mirror the coloring pipeline's alpha-visible-area semantics without coupling
  // the AITuber runtime to coloring code. Very faint antialias pixels are treated
  // as transparent; visible edge alpha is preserved for smooth mask edges.
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;
  for (let index = 0; index < data.length; index += 4) {
    data[index] = 0;
    data[index + 1] = 0;
    data[index + 2] = 0;
    if (data[index + 3] <= SCLERA_ALPHA_THRESHOLD) data[index + 3] = 0;
  }
  ctx.putImageData(imageData, 0, 0);

  return canvas.toDataURL('image/png');
}

/**
 * SimplePngRenderer adapter that maps renderer-independent gazeX/gazeY state
 * to iris translation. Blink continues to own iris clip-path while gaze uses the
 * independent CSS `translate` property. Each iris is additionally placed under
 * a stationary alpha mask generated from its matching sclera PNG, so gaze may
 * move under the eyelids without painting through transparent sclera pixels.
 */
export class GazeSimplePngRenderer extends BaseSimplePngRenderer {
  #document;
  #layout = null;
  #gazeMaxX;
  #gazeMaxUpY;
  #gazeMaxDownY;
  #gazeTransitionMs;
  #irisNodes = new Map();
  #maskEntries = new Map();
  #pendingMaskLoads = new Map();

  constructor({
    gazeMaxX = DEFAULT_GAZE_MAX_X_PX,
    gazeMaxY,
    gazeMaxUpY = gazeMaxY ?? DEFAULT_GAZE_MAX_UP_Y_PX,
    gazeMaxDownY = gazeMaxY ?? DEFAULT_GAZE_MAX_DOWN_Y_PX,
    gazeTransitionMs = DEFAULT_GAZE_TRANSITION_MS,
    ...rendererOptions
  } = {}) {
    super(rendererOptions);
    this.#document = rendererOptions.documentRef ?? globalThis.document;
    this.#gazeMaxX = nonNegativeFinite(gazeMaxX, 'gazeMaxX');
    this.#gazeMaxUpY = nonNegativeFinite(gazeMaxUpY, 'gazeMaxUpY');
    this.#gazeMaxDownY = nonNegativeFinite(gazeMaxDownY, 'gazeMaxDownY');
    this.#gazeTransitionMs = nonNegativeFinite(gazeTransitionMs, 'gazeTransitionMs');
  }

  mount(options) {
    this.#layout = validateSimplePngLayout(options?.model?.layout);
    super.mount(options);
    this.#cacheIrisNodes();
    this.#installScleraMasks();
    this.#applyGazeTransitionStyles();
    return this;
  }

  applyState(state) {
    super.applyState(state);
    this.#applyGaze(state?.gazeX, state?.gazeY);
  }

  setBlinkTransitionMs(value) {
    const result = super.setBlinkTransitionMs(value);
    this.#applyGazeTransitionStyles();
    return result;
  }

  setBlinkWarpTuning(patch) {
    const result = super.setBlinkWarpTuning(patch);
    this.#applyGazeTransitionStyles();
    return result;
  }

  resetBlinkWarpTuning() {
    const result = super.resetBlinkWarpTuning();
    this.#applyGazeTransitionStyles();
    return result;
  }

  setGazeTransitionMs(value) {
    this.#gazeTransitionMs = nonNegativeFinite(value, 'gazeTransitionMs');
    this.#applyGazeTransitionStyles();
    return this.#gazeTransitionMs;
  }

  setGazeTuning({
    maxX = this.#gazeMaxX,
    maxY,
    maxUpY = maxY ?? this.#gazeMaxUpY,
    maxDownY = maxY ?? this.#gazeMaxDownY,
  } = {}) {
    this.#gazeMaxX = nonNegativeFinite(maxX, 'gazeMaxX');
    this.#gazeMaxUpY = nonNegativeFinite(maxUpY, 'gazeMaxUpY');
    this.#gazeMaxDownY = nonNegativeFinite(maxDownY, 'gazeMaxDownY');
    const output = this.getOutputElement();
    if (output) {
      this.#applyGaze(
        Number(output.dataset.gazeX),
        Number(output.dataset.gazeY),
      );
    }
    return this.getGazeTuning();
  }

  getGazeTuning() {
    return Object.freeze({
      maxX: this.#gazeMaxX,
      // Legacy alias retained for callers that still expect the original
      // symmetric vertical-tuning property. It reflects downward travel.
      maxY: this.#gazeMaxDownY,
      maxUpY: this.#gazeMaxUpY,
      maxDownY: this.#gazeMaxDownY,
      transitionMs: this.#gazeTransitionMs,
    });
  }

  destroy() {
    for (const cleanup of this.#pendingMaskLoads.values()) cleanup();
    this.#pendingMaskLoads.clear();
    this.#maskEntries.clear();
    this.#irisNodes.clear();
    this.#layout = null;
    super.destroy();
  }

  #cacheIrisNodes() {
    this.#irisNodes.clear();
    const root = this.getOutputElement();
    for (const id of IRIS_PART_IDS) {
      const node = findPart(root, id);
      if (node) this.#irisNodes.set(id, node);
    }
  }

  #installScleraMasks() {
    const root = this.getOutputElement();
    const parts = new Map((this.#layout?.parts ?? []).map((part) => [part.id, part]));

    for (const [side, ids] of Object.entries(EYE_PARTS)) {
      const scleraNode = findPart(root, ids.sclera);
      const irisNode = this.#irisNodes.get(ids.iris);
      const scleraPart = parts.get(ids.sclera);
      const scleraImage = findImageChild(scleraNode);
      if (!scleraNode || !irisNode || !scleraPart || !scleraImage) continue;

      const install = () => {
        this.#pendingMaskLoads.delete(side);
        if (!this.getOutputElement() || this.#maskEntries.has(side)) return;
        const localSize = resolveImageLocalSize(scleraPart, scleraImage);
        if (!localSize) return;
        this.#createScleraMask(side, scleraNode, scleraImage, scleraPart, irisNode, localSize);
      };

      if (scleraImage.complete && Number(scleraImage.naturalWidth) > 0) {
        install();
      } else if (typeof scleraImage.addEventListener === 'function') {
        const onLoad = () => install();
        scleraImage.addEventListener('load', onLoad, { once: true });
        this.#pendingMaskLoads.set(side, () => scleraImage.removeEventListener?.('load', onLoad));
      }
    }
  }

  #createScleraMask(side, scleraNode, scleraImage, scleraPart, irisNode, localSize) {
    const parent = scleraNode.parentNode;
    if (!parent || irisNode.parentNode !== parent) return;

    const bounds = transformedBounds(scleraPart, localSize);
    let maskDataUrl = null;
    try {
      maskDataUrl = buildScleraMaskDataUrl(this.#document, scleraImage, scleraPart, localSize, bounds);
    } catch (error) {
      console.warn('[aituber:gaze] sclera alpha mask generation failed', error);
      return;
    }
    if (!maskDataUrl) return;

    const wrapper = this.#document.createElement('div');
    wrapper.dataset.gazeMaskSide = side;
    wrapper.dataset.gazeMaskReady = 'true';
    Object.assign(wrapper.style, {
      position: 'absolute',
      left: `${bounds.left}px`,
      top: `${bounds.top}px`,
      width: `${bounds.width}px`,
      height: `${bounds.height}px`,
      zIndex: irisNode.style.zIndex || '0',
      pointerEvents: 'none',
      overflow: 'visible',
      maskImage: `url("${maskDataUrl}")`,
      maskRepeat: 'no-repeat',
      maskPosition: '0 0',
      maskSize: '100% 100%',
      webkitMaskImage: `url("${maskDataUrl}")`,
      webkitMaskRepeat: 'no-repeat',
      webkitMaskPosition: '0 0',
      webkitMaskSize: '100% 100%',
    });

    // Keep the iris' authored transform in the original head coordinate system.
    // The wrapper is offset to the sclera bounds, so this zero-size plane cancels
    // that offset before hosting the existing iris node.
    const plane = this.#document.createElement('div');
    plane.dataset.gazeMaskPlane = side;
    Object.assign(plane.style, {
      position: 'absolute',
      left: `${-bounds.left}px`,
      top: `${-bounds.top}px`,
      width: '0px',
      height: '0px',
      overflow: 'visible',
      pointerEvents: 'none',
    });

    parent.removeChild(irisNode);
    plane.appendChild(irisNode);
    wrapper.appendChild(plane);
    parent.appendChild(wrapper);
    this.#maskEntries.set(side, { wrapper, plane });
  }

  #applyGazeTransitionStyles() {
    if (this.#irisNodes.size === 0) return;
    const blinkTransitionMs = this.getBlinkTuning().transitionMs;
    for (const node of this.#irisNodes.values()) {
      node.style.transitionProperty = 'clip-path, translate';
      node.style.transitionDuration = `${blinkTransitionMs}ms, ${this.#gazeTransitionMs}ms`;
      node.style.transitionTimingFunction = 'ease-in-out, ease-out';
    }
  }

  #applyGaze(gazeXValue, gazeYValue) {
    const gazeX = clamp(finiteOr(gazeXValue, 0), -1, 1);
    const gazeY = clamp(finiteOr(gazeYValue, 0), -1, 1);
    const x = stableNumber(gazeX * this.#gazeMaxX);
    const verticalTravel = gazeY < 0 ? this.#gazeMaxUpY : this.#gazeMaxDownY;
    const y = stableNumber(gazeY * verticalTravel);

    for (const node of this.#irisNodes.values()) {
      node.style.translate = `${x}px ${y}px`;
    }

    const root = this.getOutputElement();
    if (root) {
      root.dataset.gazeX = String(gazeX);
      root.dataset.gazeY = String(gazeY);
    }
  }
}

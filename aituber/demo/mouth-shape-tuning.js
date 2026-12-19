const DEFAULT_BASE = Object.freeze({
  mouthRx: 42,
  mouthAnchorY: 34,
  mouthClosedDepth: 8,
  mouthOpenUpperDepth: 4,
  mouthOpenLowerDepth: 38,
  tongueCx: 50,
  tongueCy: 66,
  tongueRx: 28,
  tongueRy: 16,
});

export const DEFAULT_MOUTH_SHAPE_TUNING = Object.freeze({
  widthScale: 1.8,
  closedDepthScale: 2,
  maxOpenScale: 1.5,
});

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function normalizeMouthShapeTuning(tuning = {}) {
  return Object.freeze({
    widthScale: clamp(finiteOr(tuning.widthScale, DEFAULT_MOUTH_SHAPE_TUNING.widthScale), 0.6, 3),
    closedDepthScale: clamp(finiteOr(tuning.closedDepthScale, DEFAULT_MOUTH_SHAPE_TUNING.closedDepthScale), 0.25, 4),
    maxOpenScale: clamp(finiteOr(tuning.maxOpenScale, DEFAULT_MOUTH_SHAPE_TUNING.maxOpenScale), 0.6, 2.5),
  });
}

export function captureMouthShapeBase(model) {
  const mouth = model?.layout?.parts?.find((part) => part.id === 'mouth');
  if (!mouth || mouth.renderType !== 'mouth') {
    throw new Error('renderer-owned mouth part is required');
  }

  return Object.freeze({
    mouthRx: finiteOr(mouth.mouthRx, DEFAULT_BASE.mouthRx),
    mouthAnchorY: finiteOr(mouth.mouthAnchorY, DEFAULT_BASE.mouthAnchorY),
    mouthClosedDepth: finiteOr(mouth.mouthClosedDepth, DEFAULT_BASE.mouthClosedDepth),
    mouthOpenUpperDepth: finiteOr(mouth.mouthOpenUpperDepth, DEFAULT_BASE.mouthOpenUpperDepth),
    mouthOpenLowerDepth: finiteOr(mouth.mouthOpenLowerDepth, DEFAULT_BASE.mouthOpenLowerDepth),
    tongueCx: finiteOr(mouth.tongueCx, DEFAULT_BASE.tongueCx),
    tongueCy: finiteOr(mouth.tongueCy, DEFAULT_BASE.tongueCy),
    tongueRx: finiteOr(mouth.tongueRx, DEFAULT_BASE.tongueRx),
    tongueRy: finiteOr(mouth.tongueRy, DEFAULT_BASE.tongueRy),
  });
}

export function createMouthShapeTunedModel(model, base, tuning = {}) {
  if (!model?.layout || !Array.isArray(model.layout.parts)) {
    throw new TypeError('model.layout.parts is required');
  }
  if (!base || typeof base !== 'object') throw new TypeError('mouth shape base is required');

  const normalized = normalizeMouthShapeTuning(tuning);
  const mouthIndex = model.layout.parts.findIndex((part) => part.id === 'mouth');
  if (mouthIndex < 0) throw new Error('model requires a mouth part');

  const verticalScale = normalized.maxOpenScale;
  const tongueOffsetY = base.tongueCy - base.mouthAnchorY;
  const parts = model.layout.parts.map((part, index) => {
    if (index !== mouthIndex) return part;
    return {
      ...part,
      mouthRx: base.mouthRx * normalized.widthScale,
      mouthClosedDepth: base.mouthClosedDepth * normalized.closedDepthScale,
      mouthOpenUpperDepth: base.mouthOpenUpperDepth * verticalScale,
      mouthOpenLowerDepth: base.mouthOpenLowerDepth * verticalScale,
      tongueCx: base.tongueCx,
      tongueCy: base.mouthAnchorY + (tongueOffsetY * verticalScale),
      tongueRx: base.tongueRx * normalized.widthScale,
      tongueRy: base.tongueRy * verticalScale,
    };
  });

  return {
    ...model,
    layout: {
      ...model.layout,
      parts,
    },
  };
}

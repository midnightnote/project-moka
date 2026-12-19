export function createSvgMouthDemoModel(model) {
  if (!model?.layout || !Array.isArray(model.layout.parts)) {
    throw new TypeError('model.layout.parts is required');
  }

  const mouthIndex = model.layout.parts.findIndex((part) => part.id === 'mouth');
  if (mouthIndex < 0) throw new Error('default demo model requires a mouth part');

  const parts = model.layout.parts.map((part, index) => {
    if (index !== mouthIndex) return part;
    const {
      asset: _asset,
      ...mouth
    } = part;
    return {
      ...mouth,
      renderType: 'mouth',
      width: mouth.width ?? 26,
      height: mouth.height ?? 18,
      mouthRx: mouth.mouthRx ?? 42,
      mouthRy: mouth.mouthRy ?? 30,
      mouthAnchorY: mouth.mouthAnchorY ?? 34,
      mouthClosedDepth: mouth.mouthClosedDepth ?? 8,
      mouthOpenUpperDepth: mouth.mouthOpenUpperDepth ?? 4,
      mouthOpenLowerDepth: mouth.mouthOpenLowerDepth ?? 38,
      mouthStroke: mouth.mouthStroke ?? '#2d2430',
      mouthStrokeWidth: mouth.mouthStrokeWidth ?? 5,
      fill: mouth.fill ?? '#5a2a32',
      tongueCx: mouth.tongueCx ?? 50,
      tongueCy: mouth.tongueCy ?? 66,
      tongueRx: mouth.tongueRx ?? 28,
      tongueRy: mouth.tongueRy ?? 16,
      tongueRevealOpen: mouth.tongueRevealOpen ?? 0.12,
      tongueFill: mouth.tongueFill ?? '#ef8898',
    };
  });

  return {
    rendererType: 'simple-png',
    schemaVersion: 1,
    width: model.width,
    height: model.height,
    layout: {
      ...model.layout,
      parts,
    },
  };
}

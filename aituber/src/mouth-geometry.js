function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function lerp(from, to, amount) {
  return from + ((to - from) * amount);
}

function stable(value) {
  return Number(value.toFixed(4));
}

/**
 * Build renderer-owned SVG geometry for the simple PNG mouth.
 *
 * The upper and lower lips share the same endpoints. A quadratic curve is used so
 * the idle mouth can start as a downward-bowed smile and move continuously through
 * flat into the open-mouth shape without flipping an SVG arc sweep flag.
 *
 * `mouthClosedDepth`, `mouthOpenUpperDepth`, and `mouthOpenLowerDepth` describe the
 * desired midpoint displacement. Quadratic control points therefore use twice that
 * displacement because a quadratic Bézier reaches half of its control-point offset
 * at t=0.5 when both endpoints share the same Y coordinate.
 */
export function createMouthGeometry(part = {}, mouthOpen = 0, mouthExpression = {}) {
  const openness = clamp(finiteOr(mouthOpen, 0), 0, 1);
  const baseHalfWidth = clamp(finiteOr(part.mouthRx, 42), 6, 140);
  const curveScale = clamp(finiteOr(mouthExpression?.curveScale, 1), -2, 2);
  const widthScale = clamp(finiteOr(mouthExpression?.widthScale, 1), 0.5, 1.5);
  const expressionWeight = 1 - openness;
  const effectiveWidthScale = lerp(1, widthScale, expressionWeight);
  const halfWidth = clamp(baseHalfWidth * effectiveWidthScale, 6, 140);
  const anchorY = clamp(finiteOr(part.mouthAnchorY, 34), 4, 88);
  const closedDepth = clamp(finiteOr(part.mouthClosedDepth, 8), 0.5, 46);
  const openUpperDepth = clamp(finiteOr(part.mouthOpenUpperDepth, 4), 0.5, 120);
  const openLowerDepth = clamp(finiteOr(part.mouthOpenLowerDepth, 38), 0.5, 120);

  const leftX = stable(50 - halfWidth);
  const rightX = stable(50 + halfWidth);
  const y = stable(anchorY);
  const closedControlY = anchorY + (closedDepth * 2 * curveScale);
  const openUpperControlY = anchorY - (openUpperDepth * 2);
  const openLowerControlY = anchorY + (openLowerDepth * 2);
  const upperControlY = stable(lerp(closedControlY, openUpperControlY, openness));
  const lowerControlY = stable(lerp(closedControlY, openLowerControlY, openness));

  const upperPath = `M ${leftX} ${y} Q 50 ${upperControlY} ${rightX} ${y}`;
  const lowerPath = `M ${leftX} ${y} Q 50 ${lowerControlY} ${rightX} ${y}`;
  const fillPath = `M ${leftX} ${y} Q 50 ${upperControlY} ${rightX} ${y} Q 50 ${lowerControlY} ${leftX} ${y} Z`;

  const fillOpacity = stable(clamp((openness - 0.015) / 0.08, 0, 1));
  const lowerOutlineOpacity = stable(clamp(openness / 0.12, 0, 1));
  const tongueRevealOpen = clamp(finiteOr(part.tongueRevealOpen, 0.12), 0, 1);
  const tongueOpacity = tongueRevealOpen >= 1
    ? 0
    : stable(clamp((openness - tongueRevealOpen) / 0.18, 0, 1));

  return Object.freeze({
    openness,
    expression: Object.freeze({
      curveScale: stable(curveScale),
      widthScale: stable(widthScale),
      effectiveWidthScale: stable(effectiveWidthScale),
    }),
    upperPath,
    lowerPath,
    fillPath,
    fillOpacity,
    lowerOutlineOpacity,
    tongueOpacity,
    tongue: Object.freeze({
      cx: stable(clamp(finiteOr(part.tongueCx, 50), -100, 200)),
      cy: stable(clamp(finiteOr(part.tongueCy, 66), -100, 220)),
      rx: stable(clamp(finiteOr(part.tongueRx, 28), 0.5, 140)),
      ry: stable(clamp(finiteOr(part.tongueRy, 16), 0.5, 140)),
    }),
  });
}

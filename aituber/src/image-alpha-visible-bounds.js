export const DEFAULT_ALPHA_VISIBLE_THRESHOLD = 24;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function positiveDimension(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new TypeError(`${label} must be a positive finite number`);
  }
  return number;
}

export function resolveImageLocalSize(part, image) {
  const naturalWidth = Number(image?.naturalWidth);
  const naturalHeight = Number(image?.naturalHeight);
  const hasNaturalSize = naturalWidth > 0 && naturalHeight > 0;

  if (part?.width != null && part?.height != null) {
    return {
      width: positiveDimension(part.width, `${part.id ?? 'part'}.width`),
      height: positiveDimension(part.height, `${part.id ?? 'part'}.height`),
    };
  }
  if (part?.width != null && hasNaturalSize) {
    const width = positiveDimension(part.width, `${part.id ?? 'part'}.width`);
    return { width, height: width * naturalHeight / naturalWidth };
  }
  if (part?.height != null && hasNaturalSize) {
    const height = positiveDimension(part.height, `${part.id ?? 'part'}.height`);
    return { width: height * naturalWidth / naturalHeight, height };
  }
  if (hasNaturalSize) return { width: naturalWidth, height: naturalHeight };
  return null;
}

export function measureAlphaVisibleBounds(documentRef, image, localSize, {
  alphaThreshold = DEFAULT_ALPHA_VISIBLE_THRESHOLD,
  devicePixelRatio = globalThis.devicePixelRatio,
} = {}) {
  if (!documentRef?.createElement || !image || !localSize) return null;
  const width = positiveDimension(localSize.width, 'localSize.width');
  const height = positiveDimension(localSize.height, 'localSize.height');
  const threshold = clamp(Number(alphaThreshold) || 0, 0, 255);
  const canvas = documentRef.createElement('canvas');
  if (!canvas || typeof canvas.getContext !== 'function') return null;

  const dpr = clamp(Number.isFinite(Number(devicePixelRatio)) ? Number(devicePixelRatio) : 1, 1, 3);
  canvas.width = Math.max(1, Math.ceil(width * dpr));
  canvas.height = Math.max(1, Math.ceil(height * dpr));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || typeof ctx.drawImage !== 'function' || typeof ctx.getImageData !== 'function') return null;

  ctx.clearRect?.(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData?.data;
  if (!data || data.length < canvas.width * canvas.height * 4) return null;

  let minX = canvas.width;
  let minY = canvas.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      const alpha = data[((y * canvas.width) + x) * 4 + 3];
      if (alpha <= threshold) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (maxX < minX || maxY < minY) return null;

  return Object.freeze({
    left: minX / dpr,
    top: minY / dpr,
    right: (maxX + 1) / dpr,
    bottom: (maxY + 1) / dpr,
    width: (maxX - minX + 1) / dpr,
    height: (maxY - minY + 1) / dpr,
  });
}

export function resolveInnerEdgePivot(partId, bounds) {
  if (!bounds) return null;
  const centerY = (bounds.top + bounds.bottom) / 2;
  const centerX = (bounds.left + bounds.right) / 2;
  if (partId === 'ear_l') return Object.freeze({ x: bounds.right, y: centerY, edge: 'right' });
  if (partId === 'ear_r') return Object.freeze({ x: bounds.left, y: centerY, edge: 'left' });
  // Tail art is authored pointing away from its root in local (pre part-level
  // rotation/scale) image space, with the root at the top edge; the per-part
  // `rotation`/`scale` in character.json then reorients the whole image so the
  // root lands at the body attachment point. Pivoting oscillation rotation at
  // that same top edge, rather than the image's alpha-visible center, keeps
  // the attachment point fixed while only the hanging tail swings.
  if (partId === 'tail') return Object.freeze({ x: centerX, y: bounds.top, edge: 'top' });
  throw new RangeError(`unsupported inner-edge pivot part: ${partId}`);
}

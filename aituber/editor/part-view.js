function px(value) {
  return `${value}px`;
}

/**
 * Keep editor image sizing identical to SimplePngRenderer:
 * - node dimensions are set only when the layout explicitly provides them
 * - image width/height become 100% only for explicitly fixed dimensions
 * - omitted dimensions keep the image's intrinsic sizing behavior
 */
export function applyEditorImageSizing(node, image, part) {
  if (part.width != null) node.style.width = px(part.width);
  if (part.height != null) node.style.height = px(part.height);

  // The editor stylesheet has generic image sizing, so explicitly restore
  // intrinsic sizing when a SimplePng part leaves a dimension unspecified.
  image.style.width = part.width != null ? '100%' : 'auto';
  image.style.height = part.height != null ? '100%' : 'auto';
  image.style.display = 'block';
  image.style.userSelect = 'none';
  image.style.pointerEvents = 'none';
}

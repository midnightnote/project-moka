export const SIMPLE_PNG_LAYOUT_SCHEMA = 'moup.aituber.simple-png-layout';
export const SIMPLE_PNG_LAYOUT_VERSION = 1;

const RENDER_TYPES = new Set(['group', 'image', 'mouth']);

function assertFinite(value, label) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
}

function normalizeScale(scale, label) {
  if (scale == null) return { x: 1, y: 1 };
  if (Number.isFinite(scale)) return { x: scale, y: scale };
  if (typeof scale === 'object' && scale !== null) {
    assertFinite(scale.x, `${label}.x`);
    assertFinite(scale.y, `${label}.y`);
    return { x: scale.x, y: scale.y };
  }
  throw new TypeError(`${label} must be a number or { x, y }`);
}

export function validateSimplePngLayout(layout) {
  if (!layout || typeof layout !== 'object') {
    throw new TypeError('layout must be an object');
  }
  if (layout.schema !== SIMPLE_PNG_LAYOUT_SCHEMA) {
    throw new Error(`layout.schema must be ${SIMPLE_PNG_LAYOUT_SCHEMA}`);
  }
  if (layout.version !== SIMPLE_PNG_LAYOUT_VERSION) {
    throw new Error(`unsupported layout version: ${layout.version}`);
  }
  if (!Array.isArray(layout.parts) || layout.parts.length === 0) {
    throw new Error('layout.parts must contain at least one part');
  }

  const ids = new Set();
  const normalizedParts = layout.parts.map((part, index) => {
    const label = `layout.parts[${index}]`;
    if (!part || typeof part !== 'object') throw new TypeError(`${label} must be an object`);
    if (typeof part.id !== 'string' || !part.id.trim()) throw new Error(`${label}.id is required`);
    if (ids.has(part.id)) throw new Error(`duplicate part id: ${part.id}`);
    ids.add(part.id);

    const renderType = part.renderType ?? (part.asset ? 'image' : 'group');
    if (!RENDER_TYPES.has(renderType)) throw new Error(`unsupported renderType for ${part.id}: ${renderType}`);
    if (renderType === 'image' && (typeof part.asset !== 'string' || !part.asset)) {
      throw new Error(`image part ${part.id} requires asset`);
    }

    const x = part.x ?? 0;
    const y = part.y ?? 0;
    const rotation = part.rotation ?? 0;
    const zIndex = part.zIndex ?? 0;
    assertFinite(x, `${label}.x`);
    assertFinite(y, `${label}.y`);
    assertFinite(rotation, `${label}.rotation`);
    assertFinite(zIndex, `${label}.zIndex`);

    if (part.width != null) assertFinite(part.width, `${label}.width`);
    if (part.height != null) assertFinite(part.height, `${label}.height`);

    return Object.freeze({
      ...part,
      parentId: part.parentId ?? null,
      renderType,
      x,
      y,
      rotation,
      zIndex,
      scale: normalizeScale(part.scale, `${label}.scale`),
      transformOrigin: part.transformOrigin ?? '0 0',
    });
  });

  const byId = new Map(normalizedParts.map((part) => [part.id, part]));
  for (const part of normalizedParts) {
    if (part.parentId != null && !byId.has(part.parentId)) {
      throw new Error(`unknown parentId for ${part.id}: ${part.parentId}`);
    }
    if (part.parentId === part.id) throw new Error(`part ${part.id} cannot parent itself`);
  }

  const visiting = new Set();
  const visited = new Set();
  const visit = (id) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error(`layout parent cycle detected at ${id}`);
    visiting.add(id);
    const parentId = byId.get(id).parentId;
    if (parentId) visit(parentId);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of byId.keys()) visit(id);

  return Object.freeze({
    ...layout,
    parts: Object.freeze(normalizedParts),
  });
}

export function sortPartsParentFirst(parts) {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const sorted = [];
  const emitted = new Set();

  const emit = (part) => {
    if (emitted.has(part.id)) return;
    if (part.parentId) emit(byId.get(part.parentId));
    emitted.add(part.id);
    sorted.push(part);
  };

  for (const part of parts) emit(part);
  return sorted;
}

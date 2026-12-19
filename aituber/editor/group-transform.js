function finite(value, label) {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be a finite number`);
  return value;
}

function getLayoutParts(model) {
  const parts = model?.layout?.parts;
  if (!Array.isArray(parts)) throw new TypeError('model.layout.parts must be an array');
  return parts;
}

function cloneModel(model) {
  return structuredClone(model);
}

function ensureEyeGroup(parts, target) {
  const groupId = `${target}_root`;
  const existingGroup = parts.find((part) => part.id === groupId);
  if (existingGroup) return existingGroup;

  const prefix = `${target}_`;
  const eyeParts = parts.filter((part) => (
    part.id !== groupId
    && typeof part.id === 'string'
    && part.id.startsWith(prefix)
  ));
  if (eyeParts.length === 0) throw new Error(`target group has no parts: ${target}`);

  const parentIds = new Set(eyeParts.map((part) => part.parentId ?? null));
  if (parentIds.size !== 1) {
    throw new Error(`${target} parts must share one parent before group transform`);
  }
  const [parentId] = parentIds;

  const anchor = eyeParts.reduce((acc, part, index) => {
    acc.x += finite(part.x, `${target}.parts[${index}].x`);
    acc.y += finite(part.y, `${target}.parts[${index}].y`);
    return acc;
  }, { x: 0, y: 0 });
  anchor.x /= eyeParts.length;
  anchor.y /= eyeParts.length;

  const group = {
    id: groupId,
    parentId,
    renderType: 'group',
    scale: { x: 1, y: 1 },
    rotation: 0,
    zIndex: Math.min(...eyeParts.map((part) => finite(part.zIndex ?? 0, `${part.id}.zIndex`))),
    transformOrigin: '0 0',
    x: anchor.x,
    y: anchor.y,
  };

  for (const part of eyeParts) {
    part.x = finite(part.x, `${part.id}.x`) - anchor.x;
    part.y = finite(part.y, `${part.id}.y`) - anchor.y;
    part.parentId = groupId;
  }

  parts.push(group);
  return group;
}

function applyRootDelta(root, transform, label) {
  root.x = finite(root.x, `${label}.x`) + finite(transform.deltaX, 'deltaX');
  root.y = finite(root.y, `${label}.y`) + finite(transform.deltaY, 'deltaY');
  root.rotation = finite(root.rotation ?? 0, `${label}.rotation`) + finite(transform.rotationDelta, 'rotationDelta');
}

export function applyEditorGroupTransform(model, target, patch = {}) {
  const next = cloneModel(model);
  const parts = getLayoutParts(next);
  const transform = {
    deltaX: patch.deltaX ?? 0,
    deltaY: patch.deltaY ?? 0,
    rotationDelta: patch.rotationDelta ?? 0,
  };

  if (target === 'head') {
    const head = parts.find((part) => part.id === 'head_root');
    if (!head) throw new Error('head_root was not found');
    applyRootDelta(head, transform, 'head_root');
    return next;
  }

  if (target === 'eye_l' || target === 'eye_r') {
    const group = ensureEyeGroup(parts, target);
    applyRootDelta(group, transform, group.id);
    return next;
  }

  throw new Error(`unsupported group target: ${target}`);
}

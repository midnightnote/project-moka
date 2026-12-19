import {
  createAuthoringDocumentFromJson,
  exportSimplePngModel,
} from './authoring.js';

const EYE_ROOT_IDS = Object.freeze(['eye_l_root', 'eye_r_root']);
const EPSILON = 1e-9;

function finite(value, label) {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be a finite number`);
  return value;
}

function normalizedOrigin(value) {
  return String(value ?? '0 0').trim().replace(/\s+/g, ' ');
}

function isZeroTransformOrigin(value) {
  return new Set(['0 0', '0px 0px', '0% 0%']).has(normalizedOrigin(value));
}

export function resolveEditorPartTransformOrigin(part, node, {
  getComputedStyle = globalThis.getComputedStyle,
} = {}) {
  if (!part || typeof part !== 'object') throw new TypeError('part must be an object');
  if (!node) throw new Error(`${part.id} editor node was not found`);
  if (typeof getComputedStyle !== 'function') throw new TypeError('getComputedStyle must be a function');

  if (part.renderType === 'image' && (part.width == null || part.height == null)) {
    const image = node.querySelector?.('img') ?? null;
    if (
      !image
      || image.complete !== true
      || !Number.isFinite(image.naturalWidth)
      || !Number.isFinite(image.naturalHeight)
      || image.naturalWidth <= 0
      || image.naturalHeight <= 0
    ) {
      throw new Error(`${part.id} intrinsic image size is not ready`);
    }
  }

  const values = String(getComputedStyle(node).transformOrigin ?? '').trim().split(/\s+/);
  const x = Number.parseFloat(values[0]);
  const y = Number.parseFloat(values[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error(`${part.id} transform origin could not be resolved`);
  }
  return { x, y };
}

function resolvedOriginFor(part, transformOrigins) {
  if (isZeroTransformOrigin(part.transformOrigin)) return { x: 0, y: 0 };

  const origin = transformOrigins?.[part.id];
  if (!origin) {
    throw new Error(`${part.id} requires a resolved transform origin before flattening`);
  }
  return {
    x: finite(origin.x, `${part.id}.transformOrigin.x`),
    y: finite(origin.y, `${part.id}.transformOrigin.y`),
  };
}

function flattenEyeRoot(parts, rootId, transformOrigins) {
  const rootIndex = parts.findIndex((part) => part.id === rootId);
  if (rootIndex < 0) return false;

  const root = parts[rootIndex];
  if (root.renderType !== 'group') {
    throw new Error(`${rootId} must be a group`);
  }
  if (root.parentId !== 'head_root') {
    throw new Error(`${rootId} must be a direct child of head_root`);
  }
  if (!isZeroTransformOrigin(root.transformOrigin)) {
    throw new Error(`${rootId} transformOrigin must be 0 0 before flattening`);
  }

  const rootX = finite(root.x ?? 0, `${rootId}.x`);
  const rootY = finite(root.y ?? 0, `${rootId}.y`);
  const rootRotation = finite(root.rotation ?? 0, `${rootId}.rotation`);
  const rootScaleX = finite(root.scale?.x ?? 1, `${rootId}.scale.x`);
  const rootScaleY = finite(root.scale?.y ?? 1, `${rootId}.scale.y`);

  if (rootScaleX <= 0 || rootScaleY <= 0 || Math.abs(rootScaleX - rootScaleY) > EPSILON) {
    throw new Error(`${rootId} scale must be positive and uniform before flattening`);
  }

  const radians = (rootRotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  for (const child of parts.filter((part) => part.parentId === rootId)) {
    const origin = resolvedOriginFor(child, transformOrigins);
    const childX = finite(child.x ?? 0, `${child.id}.x`);
    const childY = finite(child.y ?? 0, `${child.id}.y`);
    const childRotation = finite(child.rotation ?? 0, `${child.id}.rotation`);
    const childScaleX = finite(child.scale?.x ?? 1, `${child.id}.scale.x`);
    const childScaleY = finite(child.scale?.y ?? 1, `${child.id}.scale.y`);
    const anchoredX = (childX + origin.x) * rootScaleX;
    const anchoredY = (childY + origin.y) * rootScaleY;

    child.x = rootX + (cos * anchoredX) - (sin * anchoredY) - origin.x;
    child.y = rootY + (sin * anchoredX) + (cos * anchoredY) - origin.y;
    child.rotation = rootRotation + childRotation;
    child.scale = {
      x: childScaleX * rootScaleX,
      y: childScaleY * rootScaleY,
    };
    child.parentId = 'head_root';
  }

  parts.splice(rootIndex, 1);
  return true;
}

export function flattenEditorEyeRoots(model, { transformOrigins = {} } = {}) {
  if (!model || typeof model !== 'object') {
    throw new TypeError('model must be an object');
  }
  if (!Array.isArray(model.layout?.parts)) {
    throw new TypeError('model.layout.parts must be an array');
  }

  const next = structuredClone(model);
  for (const rootId of EYE_ROOT_IDS) {
    flattenEyeRoot(next.layout.parts, rootId, transformOrigins);
  }
  return next;
}

export function flattenEditorEyeRootsToAuthoring(documentModel, options = {}) {
  if (!documentModel || typeof documentModel !== 'object') {
    throw new TypeError('documentModel must be an authoring document');
  }

  const current = exportSimplePngModel(documentModel);
  const flattened = flattenEditorEyeRoots(current, options);
  return createAuthoringDocumentFromJson(flattened, documentModel.frame);
}

export function createEditorEyeRootResetHandler({
  getState,
  setState,
  rebuildPartOptions,
  refresh,
  setStatus,
  readTransformOrigins = () => ({}),
  transform = flattenEditorEyeRootsToAuthoring,
}) {
  return function resetEyeRoots() {
    const currentState = getState();
    const currentAuthoring = currentState?.authoring ?? null;
    if (!currentAuthoring) return false;

    const rootIds = EYE_ROOT_IDS.filter((rootId) => (
      currentAuthoring.parts.some((part) => part.id === rootId)
    ));
    if (rootIds.length === 0) {
      setStatus('解除する eye root はありません');
      return true;
    }

    const previousAuthoring = currentAuthoring;
    const previousSelectedPartId = currentState.selectedPartId ?? null;

    try {
      const candidate = transform(currentAuthoring, {
        transformOrigins: readTransformOrigins(),
      });
      const nextSelectedPartId = candidate.parts.some((part) => part.id === previousSelectedPartId)
        ? previousSelectedPartId
        : candidate.parts.find((part) => (
          part.parentId === 'head_root'
          && (part.id.startsWith('eye_l_') || part.id.startsWith('eye_r_'))
        ))?.id ?? candidate.parts[0]?.id ?? null;

      setState({ authoring: candidate, selectedPartId: nextSelectedPartId });
      rebuildPartOptions();
      if (!refresh()) {
        throw new Error('flattened eye roots could not be rendered');
      }

      setStatus(`${rootIds.join(' / ')} を head_root へ戻しました`);
      return true;
    } catch (error) {
      setState({
        authoring: previousAuthoring,
        selectedPartId: previousSelectedPartId,
      });
      rebuildPartOptions();
      refresh();
      setStatus(`目root解除失敗: ${error.message}`, 'error');
      return false;
    }
  };
}

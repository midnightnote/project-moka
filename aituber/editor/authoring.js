import {
  SIMPLE_PNG_LAYOUT_SCHEMA,
  SIMPLE_PNG_LAYOUT_VERSION,
  validateSimplePngLayout,
} from '../src/layout.js';
import {
  NEUTRAL_BODY_VARIANT_PART_IDS,
  isNeutralBodyVariantPartId,
} from '../src/emotion-body-visibility.js';

export const AITUBER_AUTHORING_SCHEMA = 'moup.aituber.simple-png-authoring';
export const AITUBER_AUTHORING_VERSION = 1;
export const SIMPLE_PNG_RENDERER_TYPE = 'simple-png';

function positiveDimension(value, label) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive finite number`);
  }
  return value;
}

function finite(value, label) {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be a finite number`);
  return value;
}

function cloneScale(scale) {
  return { x: scale.x, y: scale.y };
}

function cloneAuthoringPart(part) {
  return {
    ...part,
    position: { ...part.position },
    scale: cloneScale(part.scale),
  };
}

export function createAuthoringDocument({ width, height, layout }) {
  const frameWidth = positiveDimension(width, 'width');
  const frameHeight = positiveDimension(height, 'height');
  const validated = validateSimplePngLayout(layout);

  return {
    schema: AITUBER_AUTHORING_SCHEMA,
    version: AITUBER_AUTHORING_VERSION,
    rendererType: SIMPLE_PNG_RENDERER_TYPE,
    frame: { width: frameWidth, height: frameHeight },
    parts: validated.parts.map((part) => {
      const { x, y, ...rest } = part;
      return {
        ...rest,
        position: {
          x: x / frameWidth,
          y: y / frameHeight,
        },
        scale: cloneScale(part.scale),
      };
    }),
  };
}

export function createAuthoringDocumentFromJson(input, fallbackFrame = {}) {
  if (!input || typeof input !== 'object') throw new TypeError('input must be an object');

  if (input.schema === AITUBER_AUTHORING_SCHEMA) {
    if (input.version !== AITUBER_AUTHORING_VERSION) {
      throw new Error(`unsupported authoring version: ${input.version}`);
    }
    if (input.rendererType !== SIMPLE_PNG_RENDERER_TYPE) {
      throw new Error(`unsupported rendererType: ${input.rendererType}`);
    }
    const width = positiveDimension(input.frame?.width, 'input.frame.width');
    const height = positiveDimension(input.frame?.height, 'input.frame.height');
    const parts = input.parts.map((part, index) => {
      finite(part.position?.x, `input.parts[${index}].position.x`);
      finite(part.position?.y, `input.parts[${index}].position.y`);
      return cloneAuthoringPart(part);
    });
    return {
      schema: AITUBER_AUTHORING_SCHEMA,
      version: AITUBER_AUTHORING_VERSION,
      rendererType: SIMPLE_PNG_RENDERER_TYPE,
      frame: { width, height },
      parts,
    };
  }

  if (input.layout) {
    if (input.rendererType != null && input.rendererType !== SIMPLE_PNG_RENDERER_TYPE) {
      throw new Error(`unsupported rendererType: ${input.rendererType}`);
    }
    if (input.schemaVersion != null && input.schemaVersion !== SIMPLE_PNG_LAYOUT_VERSION) {
      throw new Error(`unsupported schemaVersion: ${input.schemaVersion}`);
    }
    return createAuthoringDocument({
      width: input.width,
      height: input.height,
      layout: input.layout,
    });
  }

  return createAuthoringDocument({
    width: fallbackFrame.width,
    height: fallbackFrame.height,
    layout: input,
  });
}

export function updateAuthoringPart(documentModel, partId, patch) {
  const part = documentModel.parts.find((item) => item.id === partId);
  if (!part) throw new Error(`unknown part: ${partId}`);

  if (patch.position) {
    if (patch.position.x != null) part.position.x = finite(patch.position.x, `${partId}.position.x`);
    if (patch.position.y != null) part.position.y = finite(patch.position.y, `${partId}.position.y`);
  }
  if (patch.scale) {
    if (patch.scale.x != null) part.scale.x = finite(patch.scale.x, `${partId}.scale.x`);
    if (patch.scale.y != null) part.scale.y = finite(patch.scale.y, `${partId}.scale.y`);
  }
  if (patch.rotation != null) part.rotation = finite(patch.rotation, `${partId}.rotation`);
  if (patch.zIndex != null) part.zIndex = finite(patch.zIndex, `${partId}.zIndex`);
  if ('parentId' in patch) part.parentId = patch.parentId || null;
  if ('transformOrigin' in patch) part.transformOrigin = String(patch.transformOrigin || '0 0');
  if ('asset' in patch && part.renderType === 'image') part.asset = String(patch.asset || '');
  if ('neutralBodyPartId' in patch) {
    const value = patch.neutralBodyPartId;
    if (value == null || value === '') {
      delete part.neutralBodyPartId;
    } else if (isNeutralBodyVariantPartId(value)) {
      part.neutralBodyPartId = value;
    } else {
      throw new Error(`${partId}.neutralBodyPartId must be one of: ${NEUTRAL_BODY_VARIANT_PART_IDS.join(', ')}`);
    }
  }
  return part;
}

export function pointerToNormalizedPosition(clientX, clientY, rect) {
  positiveDimension(rect?.width, 'rect.width');
  positiveDimension(rect?.height, 'rect.height');
  return {
    x: (clientX - rect.left) / rect.width,
    y: (clientY - rect.top) / rect.height,
  };
}

function multiplyLinear(left, right) {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
  };
}

function partLinear(part) {
  const radians = (part.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    a: cos * part.scale.x,
    b: sin * part.scale.x,
    c: -sin * part.scale.y,
    d: cos * part.scale.y,
  };
}

function invertLinear(matrix) {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  if (Math.abs(determinant) < 1e-12) {
    throw new Error('cannot drag through a zero-scale parent transform');
  }
  return {
    a: matrix.d / determinant,
    b: -matrix.b / determinant,
    c: -matrix.c / determinant,
    d: matrix.a / determinant,
  };
}

function applyLinear(matrix, x, y) {
  return {
    x: matrix.a * x + matrix.c * y,
    y: matrix.b * x + matrix.d * y,
  };
}

function getAncestorLinear(documentModel, partId) {
  const byId = new Map(documentModel.parts.map((part) => [part.id, part]));
  const part = byId.get(partId);
  if (!part) throw new Error(`unknown part: ${partId}`);

  const chain = [];
  let parentId = part.parentId;
  const visited = new Set();
  while (parentId) {
    if (visited.has(parentId)) throw new Error(`parent cycle detected at ${parentId}`);
    visited.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) throw new Error(`unknown parentId for ${partId}: ${parentId}`);
    chain.push(parent);
    parentId = parent.parentId;
  }
  chain.reverse();

  let matrix = { a: 1, b: 0, c: 0, d: 1 };
  for (const ancestor of chain) matrix = multiplyLinear(matrix, partLinear(ancestor));
  return matrix;
}

export function screenDeltaToLocalNormalized(documentModel, partId, deltaX, deltaY, rect) {
  positiveDimension(rect?.width, 'rect.width');
  positiveDimension(rect?.height, 'rect.height');
  const logicalDelta = {
    x: finite(deltaX, 'deltaX') * documentModel.frame.width / rect.width,
    y: finite(deltaY, 'deltaY') * documentModel.frame.height / rect.height,
  };
  const local = applyLinear(invertLinear(getAncestorLinear(documentModel, partId)), logicalDelta.x, logicalDelta.y);
  return {
    x: local.x / documentModel.frame.width,
    y: local.y / documentModel.frame.height,
  };
}

export function exportSimplePngModel(documentModel) {
  if (documentModel.rendererType !== SIMPLE_PNG_RENDERER_TYPE) {
    throw new Error(`unsupported rendererType: ${documentModel.rendererType}`);
  }
  const width = positiveDimension(documentModel.frame?.width, 'document.frame.width');
  const height = positiveDimension(documentModel.frame?.height, 'document.frame.height');

  const parts = documentModel.parts.map((part, index) => {
    finite(part.position?.x, `document.parts[${index}].position.x`);
    finite(part.position?.y, `document.parts[${index}].position.y`);
    const { position, ...rest } = part;
    return {
      ...rest,
      x: position.x * width,
      y: position.y * height,
      scale: cloneScale(part.scale),
    };
  });

  const layout = validateSimplePngLayout({
    schema: SIMPLE_PNG_LAYOUT_SCHEMA,
    version: SIMPLE_PNG_LAYOUT_VERSION,
    rendererType: SIMPLE_PNG_RENDERER_TYPE,
    schemaVersion: SIMPLE_PNG_LAYOUT_VERSION,
    coordinateSystem: {
      origin: 'top-left',
      x: 'right-positive',
      y: 'down-positive',
      rotation: 'degrees-clockwise',
      authoringPosition: 'normalized-avatar-frame',
      serializedPosition: 'css-px-in-logical-frame',
    },
    parts,
  });

  return {
    rendererType: SIMPLE_PNG_RENDERER_TYPE,
    schemaVersion: SIMPLE_PNG_LAYOUT_VERSION,
    width,
    height,
    layout,
    authoring: {
      schema: AITUBER_AUTHORING_SCHEMA,
      version: AITUBER_AUTHORING_VERSION,
      coordinateSpace: 'normalized-avatar-frame',
      positions: Object.fromEntries(documentModel.parts.map((part) => [
        part.id,
        { x: part.position.x, y: part.position.y },
      ])),
    },
  };
}

export function serializeSimplePngModel(documentModel) {
  return JSON.stringify(exportSimplePngModel(documentModel), null, 2);
}

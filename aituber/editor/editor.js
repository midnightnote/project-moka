import { resolveAvatarAssetUrl } from '../src/asset-url.js';
import { sortPartsParentFirst } from '../src/layout.js';
import {
  BODY_MOTION_ROOT_ID,
  emotionForBodyPartId,
  readNeutralBodySelection,
  resolveNeutralBodyPreviewOverride,
} from '../src/emotion-body-visibility.js';
import { SimplePngRenderer } from '../src/renderers/SimplePngRenderer.js';
import {
  createAuthoringDocument,
  exportSimplePngModel,
  screenDeltaToLocalNormalized,
  serializeSimplePngModel,
  updateAuthoringPart,
} from './authoring.js';
import {
  createEditorEyeRootResetHandler,
  resolveEditorPartTransformOrigin,
} from './eye-root-reset.js';
import { createEditorGroupApplyHandler } from './group-controller.js';
import { parseValidatedAuthoringJson } from './import.js';
import { applyEditorImageSizing } from './part-view.js';
import {
  applyBodyPreviewVisibility,
  collectPartNodes,
} from './body-preview.js';

const DEFAULT_FRAME = { width: 340, height: 420 };
const editorStage = document.querySelector('#editor-stage');
const previewHost = document.querySelector('#renderer-preview');
const bodyPreviewEmotionInput = document.querySelector('#body-preview-emotion');
const neutralBodySelectInput = document.querySelector('#neutral-body-select');
const statusEl = document.querySelector('#status');
const partSelect = document.querySelector('#part-select');
const parentInput = document.querySelector('#parent-input');
const xInput = document.querySelector('#x-input');
const yInput = document.querySelector('#y-input');
const scaleXInput = document.querySelector('#scale-x-input');
const scaleYInput = document.querySelector('#scale-y-input');
const rotationInput = document.querySelector('#rotation-input');
const zInput = document.querySelector('#z-input');
const originInput = document.querySelector('#origin-input');
const assetInput = document.querySelector('#asset-input');
const assetRow = document.querySelector('#asset-row');
const applyButton = document.querySelector('#apply-button');
const groupTargetInput = document.querySelector('#group-target');
const groupDxInput = document.querySelector('#group-dx');
const groupDyInput = document.querySelector('#group-dy');
const groupRotationInput = document.querySelector('#group-rotation');
const groupApplyButton = document.querySelector('#group-apply-button');
const eyeRootResetButton = document.querySelector('#eye-root-reset-button');
const jsonOutput = document.querySelector('#json-output');
const copyButton = document.querySelector('#copy-button');
const importButton = document.querySelector('#import-button');

let authoring = null;
let selectedPartId = null;
let previewRenderer = null;
let drag = null;
let bodyPreviewEmotion = 'neutral';
// Editor-only override so a selected hidden normal-body variant can still be edited.
let previewNeutralBodyPartId = null;

function neutralBodyPreviewSelection() {
  return previewNeutralBodyPartId ?? readNeutralBodySelection(authoring?.parts);
}

function syncNeutralBodySelectInput() {
  if (!neutralBodySelectInput) return;
  neutralBodySelectInput.value = readNeutralBodySelection(authoring?.parts) ?? '';
}

function setStatus(message, kind = 'ok') {
  statusEl.textContent = message;
  statusEl.dataset.kind = kind;
}

function selectedPart() {
  return authoring.parts.find((part) => part.id === selectedPartId) ?? null;
}

function partTransform(part) {
  const { width, height } = authoring.frame;
  return `translate(${part.position.x * width}px, ${part.position.y * height}px) rotate(${part.rotation}deg) scale(${part.scale.x}, ${part.scale.y})`;
}

function buildMouth(part) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.pointerEvents = 'none';
  const ellipse = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
  ellipse.setAttribute('cx', '50');
  ellipse.setAttribute('cy', '50');
  ellipse.setAttribute('rx', String(part.mouthRx ?? 36));
  ellipse.setAttribute('ry', String(part.mouthRy ?? 28));
  ellipse.setAttribute('fill', part.fill ?? '#4a1f24');
  svg.appendChild(ellipse);
  return svg;
}

function renderEditorStage() {
  editorStage.innerHTML = '';
  editorStage.style.width = `${authoring.frame.width}px`;
  editorStage.style.height = `${authoring.frame.height}px`;
  const nodes = new Map();

  for (const part of sortPartsParentFirst(authoring.parts)) {
    const node = document.createElement('div');
    node.className = `editor-node${part.id === selectedPartId ? ' is-selected' : ''}`;
    node.dataset.partId = part.id;
    node.style.zIndex = String(part.zIndex);
    node.style.transformOrigin = part.transformOrigin;
    node.style.transform = partTransform(part);

    if (part.width != null) node.style.width = `${part.width}px`;
    if (part.height != null) node.style.height = `${part.height}px`;

    if (part.renderType === 'image') {
      const image = document.createElement('img');
      image.src = resolveAvatarAssetUrl(part.asset);
      image.alt = '';
      image.draggable = false;
      applyEditorImageSizing(node, image, part);
      node.appendChild(image);
    } else if (part.renderType === 'mouth') {
      node.appendChild(buildMouth(part));
    }

    const anchor = document.createElement('span');
    anchor.className = 'editor-anchor';
    node.appendChild(anchor);
    const label = document.createElement('span');
    label.className = 'editor-label';
    label.textContent = part.id;
    node.appendChild(label);

    node.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      selectPart(part.id);
      editorStage.setPointerCapture(event.pointerId);
      drag = {
        pointerId: event.pointerId,
        partId: part.id,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPosition: { ...part.position },
      };
    });

    const parentNode = part.parentId ? nodes.get(part.parentId) : editorStage;
    parentNode.appendChild(node);
    nodes.set(part.id, node);
  }
  applyBodyPreviewVisibility(nodes, bodyPreviewEmotion, neutralBodyPreviewSelection());
}

function renderPreview(model) {
  previewRenderer?.destroy();
  previewRenderer = new SimplePngRenderer();
  previewHost.innerHTML = '';
  previewHost.style.width = `${model.width}px`;
  previewHost.style.height = `${model.height}px`;
  previewRenderer.mount({ container: previewHost, model });
  applyBodyPreviewVisibility(
    collectPartNodes(previewRenderer.getOutputElement()),
    bodyPreviewEmotion,
    neutralBodyPreviewSelection(),
  );
}

function rebuildPartOptions() {
  partSelect.innerHTML = '';
  for (const part of authoring.parts) {
    const option = document.createElement('option');
    option.value = part.id;
    option.textContent = `${part.id} (${part.renderType})`;
    partSelect.appendChild(option);
  }
  partSelect.value = selectedPartId;
}

function rebuildParentOptions() {
  const part = selectedPart();
  parentInput.innerHTML = '';
  const none = document.createElement('option');
  none.value = '';
  none.textContent = '(root)';
  parentInput.appendChild(none);
  for (const candidate of authoring.parts) {
    if (candidate.id === part.id) continue;
    const option = document.createElement('option');
    option.value = candidate.id;
    option.textContent = candidate.id;
    parentInput.appendChild(option);
  }
  parentInput.value = part.parentId ?? '';
}

function syncControls() {
  const part = selectedPart();
  if (!part) return;
  partSelect.value = part.id;
  xInput.value = part.position.x.toFixed(4);
  yInput.value = part.position.y.toFixed(4);
  scaleXInput.value = part.scale.x;
  scaleYInput.value = part.scale.y;
  rotationInput.value = part.rotation;
  zInput.value = part.zIndex;
  originInput.value = part.transformOrigin;
  assetRow.hidden = part.renderType !== 'image';
  assetInput.value = part.renderType === 'image' ? part.asset : '';
  rebuildParentOptions();
}

function refresh({ controls = true } = {}) {
  try {
    const model = exportSimplePngModel(authoring);
    renderEditorStage();
    renderPreview(model);
    jsonOutput.value = serializeSimplePngModel(authoring);
    syncNeutralBodySelectInput();
    if (controls) syncControls();
    setStatus(`${authoring.parts.length} parts / JSON valid`);
    return true;
  } catch (error) {
    setStatus(error.message, 'error');
    return false;
  }
}

function selectPart(partId) {
  selectedPartId = partId;
  const selectedBodyEmotion = emotionForBodyPartId(partId);
  if (selectedBodyEmotion) {
    bodyPreviewEmotion = selectedBodyEmotion;
    bodyPreviewEmotionInput.value = selectedBodyEmotion;
  }
  previewNeutralBodyPartId = resolveNeutralBodyPreviewOverride(
    authoring.parts,
    partId,
    previewNeutralBodyPartId,
  );
  rebuildPartOptions();
  refresh();
}

function commitSelectedPatch(patch, successMessage = null) {
  const part = selectedPart();
  if (!part) return false;
  const before = structuredClone(part);
  try {
    updateAuthoringPart(authoring, part.id, patch);
    exportSimplePngModel(authoring);
  } catch (error) {
    Object.keys(part).forEach((key) => delete part[key]);
    Object.assign(part, before);
    setStatus(error.message, 'error');
    return false;
  }
  if (!refresh()) return false;
  if (successMessage) setStatus(successMessage);
  return true;
}

function numberFrom(input, label) {
  const value = Number(input.value);
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
  return value;
}

function applySelectedControls() {
  const part = selectedPart();
  if (!part) return;
  try {
    const patch = {
      position: {
        x: numberFrom(xInput, 'x'),
        y: numberFrom(yInput, 'y'),
      },
      scale: {
        x: numberFrom(scaleXInput, 'scale X'),
        y: numberFrom(scaleYInput, 'scale Y'),
      },
      rotation: numberFrom(rotationInput, 'rotation'),
      zIndex: numberFrom(zInput, 'zIndex'),
      parentId: parentInput.value || null,
      transformOrigin: originInput.value,
    };
    if (part.renderType === 'image') {
      patch.asset = assetInput.value;
    }
    commitSelectedPatch(patch, `${part.id} にフォームの値を適用しました`);
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

function resetGroupControls() {
  groupDxInput.value = '0';
  groupDyInput.value = '0';
  groupRotationInput.value = '0';
}

function readEditorTransformOrigins() {
  const eyeRootIds = new Set(['eye_l_root', 'eye_r_root']);
  const nodesById = new Map(
    Array.from(editorStage.querySelectorAll('.editor-node[data-part-id]'))
      .map((node) => [node.dataset.partId, node]),
  );
  const origins = {};

  for (const part of authoring.parts) {
    if (!eyeRootIds.has(part.parentId)) continue;
    origins[part.id] = resolveEditorPartTransformOrigin(
      part,
      nodesById.get(part.id),
      { getComputedStyle: (node) => window.getComputedStyle(node) },
    );
  }
  return origins;
}

const applyGroupControls = createEditorGroupApplyHandler({
  getState: () => ({ authoring, selectedPartId }),
  setState: (nextState) => {
    authoring = nextState.authoring;
    selectedPartId = nextState.selectedPartId;
  },
  readRequest: () => ({
    target: groupTargetInput.value,
    patch: {
      deltaX: numberFrom(groupDxInput, 'group delta X'),
      deltaY: numberFrom(groupDyInput, 'group delta Y'),
      rotationDelta: numberFrom(groupRotationInput, 'group rotation'),
    },
  }),
  rebuildPartOptions,
  refresh,
  resetControls: resetGroupControls,
  setStatus,
});

const resetEyeRoots = createEditorEyeRootResetHandler({
  getState: () => ({ authoring, selectedPartId }),
  setState: (nextState) => {
    authoring = nextState.authoring;
    selectedPartId = nextState.selectedPartId;
  },
  rebuildPartOptions,
  refresh,
  setStatus,
  readTransformOrigins: readEditorTransformOrigins,
});

editorStage.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  event.preventDefault();
  try {
    const delta = screenDeltaToLocalNormalized(
      authoring,
      drag.partId,
      event.clientX - drag.startClientX,
      event.clientY - drag.startClientY,
      editorStage.getBoundingClientRect(),
    );
    updateAuthoringPart(authoring, drag.partId, {
      position: {
        x: drag.startPosition.x + delta.x,
        y: drag.startPosition.y + delta.y,
      },
    });
    refresh();
  } catch (error) {
    setStatus(error.message, 'error');
  }
});

function finishDrag(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (editorStage.hasPointerCapture(event.pointerId)) editorStage.releasePointerCapture(event.pointerId);
  drag = null;
  refresh();
}
editorStage.addEventListener('pointerup', finishDrag);
editorStage.addEventListener('pointercancel', finishDrag);

bodyPreviewEmotionInput.addEventListener('change', () => {
  bodyPreviewEmotion = bodyPreviewEmotionInput.value;
  previewNeutralBodyPartId = null;
  refresh({ controls: false });
  setStatus(`body preview: ${bodyPreviewEmotion}`);
});
neutralBodySelectInput?.addEventListener('change', () => {
  const before = structuredClone(authoring.parts.find((part) => part.id === BODY_MOTION_ROOT_ID) ?? null);
  if (!before) {
    setStatus(`${BODY_MOTION_ROOT_ID} がないため通常bodyを選択できません`, 'error');
    syncNeutralBodySelectInput();
    return;
  }
  try {
    updateAuthoringPart(authoring, BODY_MOTION_ROOT_ID, { neutralBodyPartId: neutralBodySelectInput.value });
    previewNeutralBodyPartId = null;
    bodyPreviewEmotion = 'neutral';
    bodyPreviewEmotionInput.value = 'neutral';
    refresh({ controls: false });
    setStatus(`通常body: ${neutralBodySelectInput.value || '自動（normal優先）'}`);
  } catch (error) {
    const index = authoring.parts.findIndex((part) => part.id === BODY_MOTION_ROOT_ID);
    authoring.parts[index] = before;
    syncNeutralBodySelectInput();
    setStatus(`通常body選択失敗: ${error.message}`, 'error');
  }
});
partSelect.addEventListener('change', () => selectPart(partSelect.value));
applyButton.addEventListener('click', applySelectedControls);
groupApplyButton.addEventListener('click', applyGroupControls);
eyeRootResetButton.addEventListener('click', resetEyeRoots);

copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(jsonOutput.value);
    setStatus('JSONをコピーしました');
  } catch {
    jsonOutput.select();
    setStatus('clipboardが使えないためJSONを選択しました');
  }
});

importButton.addEventListener('click', () => {
  const previousAuthoring = authoring;
  const previousSelectedPartId = selectedPartId;
  try {
    const candidate = parseValidatedAuthoringJson(
      jsonOutput.value,
      authoring?.frame ?? DEFAULT_FRAME,
    );
    authoring = candidate;
    selectedPartId = authoring.parts[0]?.id ?? null;
    previewNeutralBodyPartId = null;
    rebuildPartOptions();
    if (!refresh()) {
      throw new Error('imported model could not be rendered');
    }
    setStatus('JSONを読み込みました');
  } catch (error) {
    authoring = previousAuthoring;
    selectedPartId = previousSelectedPartId;
    if (authoring) {
      rebuildPartOptions();
      refresh();
    }
    setStatus(`JSON読込失敗: ${error.message}`, 'error');
  }
});

async function boot() {
  try {
    const layout = await fetch('../demo/character.json').then((response) => {
      if (!response.ok) throw new Error(`character.json: HTTP ${response.status}`);
      return response.json();
    });
    authoring = createAuthoringDocument({ ...DEFAULT_FRAME, layout });
    previewNeutralBodyPartId = null;
    bodyPreviewEmotion = 'neutral';
    bodyPreviewEmotionInput.value = bodyPreviewEmotion;
    selectedPartId = authoring.parts.find((part) => part.id === 'head')?.id ?? authoring.parts[0].id;
    rebuildPartOptions();
    refresh();
  } catch (error) {
    setStatus(`初期化失敗: ${error.message}`, 'error');
  }
}

boot();

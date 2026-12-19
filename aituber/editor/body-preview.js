import {
  BODY_VARIANT_PART_IDS,
  NEUTRAL_SHARED_ACCESSORY_PART_IDS,
  resolveBodyPartIdForEmotion,
  shouldShowNeutralSharedAccessories,
} from '../src/emotion-body-visibility.js';

export function collectPartNodes(root) {
  const nodes = new Map();
  const visit = (node) => {
    const partId = node?.dataset?.partId;
    if (partId) nodes.set(partId, node);
    for (const child of node?.children ?? []) visit(child);
  };
  visit(root);
  return nodes;
}

export function resolveAvailableBodyPartId(nodes, emotion, neutralBodySelection = null) {
  return resolveBodyPartIdForEmotion((partId) => nodes.has(partId), emotion, neutralBodySelection);
}

export function applyBodyPreviewVisibility(nodes, emotion, neutralBodySelection = null) {
  const activePartId = resolveAvailableBodyPartId(nodes, emotion, neutralBodySelection);
  for (const partId of BODY_VARIANT_PART_IDS) {
    const node = nodes.get(partId);
    if (node) node.style.display = partId === activePartId ? '' : 'none';
  }
  const showSharedAccessories = shouldShowNeutralSharedAccessories(activePartId);
  for (const partId of NEUTRAL_SHARED_ACCESSORY_PART_IDS) {
    const node = nodes.get(partId);
    if (node) node.style.display = showSharedAccessories ? '' : 'none';
  }
  return activePartId;
}

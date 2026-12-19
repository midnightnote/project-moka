import { normalizeEmotion } from './avatar-state.js';

export const BODY_MOTION_ROOT_ID = 'body_root';
// Legacy part-composited neutral body. Kept as a selectable normal body.
export const NEUTRAL_BODY_PART_ID = 'body_neutral_root';
export const LEGACY_NEUTRAL_BODY_PART_ID = NEUTRAL_BODY_PART_ID;
// Single-image normal body. Default normal body when present.
export const NORMAL_BODY_PART_ID = 'body_normal';
// body_root field persisting which normal-body variant is shown for neutral.
export const NEUTRAL_BODY_SELECTION_FIELD = 'neutralBodyPartId';

export const NEUTRAL_BODY_VARIANT_PART_IDS = Object.freeze([
  NORMAL_BODY_PART_ID,
  LEGACY_NEUTRAL_BODY_PART_ID,
]);

export const EMOTION_BODY_PART_IDS = Object.freeze({
  happy: 'body_emotion_happy',
  surprised: 'body_emotion_surprised',
  curious: 'body_emotion_curious',
  sad: 'body_emotion_sad',
});

export const BODY_VARIANT_PART_IDS = Object.freeze([
  ...NEUTRAL_BODY_VARIANT_PART_IDS,
  ...Object.values(EMOTION_BODY_PART_IDS),
]);

export function isNeutralBodyVariantPartId(partId) {
  return NEUTRAL_BODY_VARIANT_PART_IDS.includes(partId);
}

// Lanyard/name-tag: shared accessories authored once under body_root
// (outside any single body-variant subtree) so both normal-body variants show
// them. happy/surprised/curious/sad keep their own baked-in lanyard/name-tag
// art plus a per-emotion name_tag_draw1_* overlay, so these shared nodes must
// stay hidden whenever a non-neutral body is active. Legacy layouts without
// any body-variant part fall back to body_root itself; that
// fallback is a neutral body too, so the shared accessories must stay shown.
export const NEUTRAL_SHARED_ACCESSORY_PART_IDS = Object.freeze(['lanyard', 'name_tag']);

/** Whether the shared lanyard/name-tag accessories should be visible for the given active body-variant part id. */
export function shouldShowNeutralSharedAccessories(activeBodyPartId) {
  return isNeutralBodyVariantPartId(activeBodyPartId) || activeBodyPartId === BODY_MOTION_ROOT_ID;
}

/** Reads the persisted normal-body selection from layout parts (body_root field). */
export function readNeutralBodySelection(parts) {
  const bodyRoot = (parts ?? []).find((part) => part?.id === BODY_MOTION_ROOT_ID);
  const selected = bodyRoot?.[NEUTRAL_BODY_SELECTION_FIELD];
  return isNeutralBodyVariantPartId(selected) ? selected : null;
}

/**
 * Resolves the normal body shown for neutral. `has(partId)` reports availability.
 * Preference order: explicit selection -> body_normal -> legacy neutral composite.
 * Older layouts without body_normal therefore keep the legacy neutral body.
 */
export function resolveNeutralBodyPartId(has, selection = null) {
  const candidates = isNeutralBodyVariantPartId(selection)
    ? [selection, ...NEUTRAL_BODY_VARIANT_PART_IDS]
    : NEUTRAL_BODY_VARIANT_PART_IDS;
  return candidates.find((partId) => has(partId)) ?? null;
}

export function bodyPartIdForEmotion(emotion, neutralBodyPartId = NEUTRAL_BODY_PART_ID) {
  const resolvedEmotion = normalizeEmotion(emotion);
  return EMOTION_BODY_PART_IDS[resolvedEmotion] ?? neutralBodyPartId;
}

/**
 * Shared runtime/editor rule: requested emotion body if present, else the
 * selected/available normal body, else body_root.
 */
export function resolveBodyPartIdForEmotion(has, emotion, selection = null) {
  const resolvedEmotion = normalizeEmotion(emotion);
  const emotionPartId = EMOTION_BODY_PART_IDS[resolvedEmotion];
  if (emotionPartId && has(emotionPartId)) return emotionPartId;
  return resolveNeutralBodyPartId(has, selection) ?? BODY_MOTION_ROOT_ID;
}

export function emotionForBodyPartId(partId) {
  if (isNeutralBodyVariantPartId(partId)) return 'neutral';
  return Object.entries(EMOTION_BODY_PART_IDS)
    .find(([, candidatePartId]) => candidatePartId === partId)?.[0] ?? null;
}

function isPartWithinVariant(parts, partId, variantId) {
  const byId = new Map((parts ?? []).map((part) => [part.id, part]));
  let current = byId.get(partId);
  while (current) {
    if (current.id === variantId) return true;
    current = current.parentId ? byId.get(current.parentId) : null;
  }
  return false;
}

/**
 * Editor-only preview override for a hidden normal-body variant being edited.
 * Selecting a variant (or a part nested under it) keeps/sets the override;
 * moving selection to a part outside that variant's subtree clears it so the
 * stage/preview fall back to the persisted selection (matches runtime/export).
 */
export function resolveNeutralBodyPreviewOverride(parts, nextPartId, currentOverride = null) {
  if (isNeutralBodyVariantPartId(nextPartId)) return nextPartId;
  if (!currentOverride) return null;
  return isPartWithinVariant(parts, nextPartId, currentOverride) ? currentOverride : null;
}

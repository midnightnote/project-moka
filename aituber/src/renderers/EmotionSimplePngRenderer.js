import { AVATAR_EMOTIONS, normalizeEmotion } from '../avatar-state.js';
import {
  BODY_VARIANT_PART_IDS,
  NEUTRAL_SHARED_ACCESSORY_PART_IDS,
  readNeutralBodySelection,
  resolveBodyPartIdForEmotion,
  shouldShowNeutralSharedAccessories,
} from '../emotion-body-visibility.js';
import { SpeakingHeadMotionSimplePngRenderer } from './SpeakingHeadMotionSimplePngRenderer.js';

const DEFAULT_EMOTION_TRANSITION_MS = 160;
const ZERO_PART_POSE = Object.freeze({ x: 0, y: 0, rotation: 0 });
const ZERO_HEAD_POSE = Object.freeze({ x: 0, y: 0, rotation: 0 });
const ZERO_GAZE = Object.freeze({ x: 0, y: 0 });
const ZERO_POSITION_OFFSET = Object.freeze({ x: 0, y: 0 });
const NEUTRAL_IRIS_SCALE = Object.freeze({ scale: 1 });
const NEUTRAL_MOUTH_EXPRESSION = Object.freeze({ curveScale: 1, widthScale: 1 });
const NEUTRAL_EMOTION_HEAD_TRANSFORM = 'translate(0px, 0px) rotate(0deg)';

// Self-driven reciprocating ("ping-pong") motion, additive on top of the pose
// above. One entry per independently steerable part: left ear, right ear,
// flower, tail. Position (x/y) is part of the schema for every part so saved
// presets/editor UI stay uniform, but only ear/tail currently render it:
// flower's existing root-to-tip warp pipeline only consumes an angle input, so
// angle is the field every part is guaranteed to use (position stays optional).
const OSCILLATION_PARTS = Object.freeze(['earLeft', 'earRight', 'flower', 'tail']);
const DEFAULT_OSCILLATION_PART = Object.freeze({
  enabled: false,
  startAngle: 0,
  endAngle: 0,
  durationMs: 1000,
  startX: 0,
  startY: 0,
  endX: 0,
  endY: 0,
});
const ZERO_OSCILLATION = Object.freeze(
  Object.fromEntries(OSCILLATION_PARTS.map((part) => [part, DEFAULT_OSCILLATION_PART])),
);

// Tentative, intentionally visible placeholder defaults (project owner will
// tune later). neutral/sad stay subtle; happy is pronounced; curious sits in
// between. Surprised keeps flower oscillation but disables ear/tail oscillation.
const NEUTRAL_OSCILLATION_DEFAULTS = Object.freeze({
  earLeft: Object.freeze({ enabled: true, startAngle: -2, endAngle: 2, durationMs: 1500 }),
  earRight: Object.freeze({ enabled: true, startAngle: -2, endAngle: 2, durationMs: 1650 }),
  flower: Object.freeze({ enabled: true, startAngle: -1.5, endAngle: 1.5, durationMs: 1800 }),
  tail: Object.freeze({ enabled: true, startAngle: -3, endAngle: 3, durationMs: 1400 }),
});
const HAPPY_OSCILLATION_DEFAULTS = Object.freeze({
  earLeft: Object.freeze({ enabled: true, startAngle: -6, endAngle: 10, durationMs: 200 }),
  earRight: Object.freeze({ enabled: true, startAngle: 6, endAngle: -10, durationMs: 200 }),
  flower: NEUTRAL_OSCILLATION_DEFAULTS.flower,
  tail: Object.freeze({ enabled: true, startAngle: -10, endAngle: 14, durationMs: 100 }),
});
const SURPRISED_OSCILLATION_DEFAULTS = Object.freeze({
  earLeft: Object.freeze({ enabled: false, startAngle: -8, endAngle: 8, durationMs: 500 }),
  earRight: Object.freeze({ enabled: false, startAngle: 8, endAngle: -8, durationMs: 500 }),
  flower: NEUTRAL_OSCILLATION_DEFAULTS.flower,
  tail: Object.freeze({ enabled: false, startAngle: -12, endAngle: 12, durationMs: 480 }),
});
const CURIOUS_OSCILLATION_DEFAULTS = Object.freeze({
  earLeft: Object.freeze({ enabled: true, startAngle: -4, endAngle: 7, durationMs: 900 }),
  earRight: Object.freeze({ enabled: true, startAngle: 4, endAngle: -7, durationMs: 900 }),
  flower: NEUTRAL_OSCILLATION_DEFAULTS.flower,
  tail: Object.freeze({ enabled: true, startAngle: -6, endAngle: 9, durationMs: 850 }),
});
const SAD_OSCILLATION_DEFAULTS = Object.freeze({
  earLeft: Object.freeze({ enabled: true, startAngle: -1.5, endAngle: 1, durationMs: 2000 }),
  earRight: Object.freeze({ enabled: true, startAngle: -1, endAngle: 1.5, durationMs: 2100 }),
  flower: Object.freeze({ enabled: true, startAngle: -1, endAngle: 1, durationMs: 2200 }),
  tail: Object.freeze({ enabled: true, startAngle: -2, endAngle: 1.5, durationMs: 1900 }),
});

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function nonNegativeFinite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(`${label} must be a non-negative finite number`);
  }
  return number;
}

function pose(source = {}, fallback = ZERO_PART_POSE) {
  return {
    x: finiteNumber(source?.x, fallback.x),
    y: finiteNumber(source?.y, fallback.y),
    rotation: finiteNumber(source?.rotation, fallback.rotation),
  };
}

function gaze(source = {}, fallback = ZERO_GAZE) {
  return {
    x: finiteNumber(source?.x, fallback.x),
    y: finiteNumber(source?.y, fallback.y),
  };
}

function positionOffset(source = {}, fallback = ZERO_POSITION_OFFSET) {
  return {
    x: finiteNumber(source?.x, fallback.x),
    y: finiteNumber(source?.y, fallback.y),
  };
}

function irisScale(source = {}, fallback = NEUTRAL_IRIS_SCALE) {
  return {
    scale: Math.min(1.5, Math.max(0.5, finiteNumber(source?.scale, fallback.scale))),
  };
}

function unitInterval(value, fallback = 1) {
  const number = Number(value);
  const resolved = Number.isFinite(number) ? number : fallback;
  return Math.min(1, Math.max(0, resolved));
}

function mouthExpression(source = {}, fallback = NEUTRAL_MOUTH_EXPRESSION) {
  return {
    curveScale: Math.min(2, Math.max(-2, finiteNumber(source?.curveScale, fallback.curveScale))),
    widthScale: Math.min(1.5, Math.max(0.5, finiteNumber(source?.widthScale, fallback.widthScale))),
  };
}

// Deliberately lenient (never throws): this schema is reachable from imported
// browser-storage/exported JSON authored before this field existed, or edited
// by hand. Any missing/invalid sub-field silently falls back rather than
// corrupting the rest of the preset merge.
function oscillationPart(source = {}, fallback = DEFAULT_OSCILLATION_PART) {
  return {
    enabled: typeof source?.enabled === 'boolean' ? source.enabled : Boolean(fallback.enabled),
    startAngle: finiteNumber(source?.startAngle, fallback.startAngle),
    endAngle: finiteNumber(source?.endAngle, fallback.endAngle),
    durationMs: finiteNumber(source?.durationMs, fallback.durationMs),
    startX: finiteNumber(source?.startX, fallback.startX),
    startY: finiteNumber(source?.startY, fallback.startY),
    endX: finiteNumber(source?.endX, fallback.endX),
    endY: finiteNumber(source?.endY, fallback.endY),
  };
}

function oscillation(source = {}, fallback = ZERO_OSCILLATION) {
  const result = {};
  for (const part of OSCILLATION_PARTS) {
    result[part] = Object.freeze(
      oscillationPart(source?.[part], fallback?.[part] ?? DEFAULT_OSCILLATION_PART),
    );
  }
  return Object.freeze(result);
}

function cloneOscillation(value) {
  const result = {};
  for (const part of OSCILLATION_PARTS) result[part] = { ...(value?.[part] ?? DEFAULT_OSCILLATION_PART) };
  return result;
}

function preset({
  eyeOpen = 1,
  mouth = NEUTRAL_MOUTH_EXPRESSION,
  head = ZERO_HEAD_POSE,
  gaze: gazeValue = ZERO_GAZE,
  irisLeft = NEUTRAL_IRIS_SCALE,
  irisRight = NEUTRAL_IRIS_SCALE,
  earLeft = ZERO_PART_POSE,
  earRight = ZERO_PART_POSE,
  tail = ZERO_POSITION_OFFSET,
  eyebrowLeft = ZERO_PART_POSE,
  eyebrowRight = ZERO_PART_POSE,
  upperLidLeft = ZERO_PART_POSE,
  upperLidRight = ZERO_PART_POSE,
  lowerLidLeft = ZERO_PART_POSE,
  lowerLidRight = ZERO_PART_POSE,
  oscillation: oscillationValue = ZERO_OSCILLATION,
} = {}) {
  return Object.freeze({
    eyeOpen: unitInterval(eyeOpen, 1),
    mouth: Object.freeze(mouthExpression(mouth)),
    head: Object.freeze(pose(head, ZERO_HEAD_POSE)),
    gaze: Object.freeze(gaze(gazeValue, ZERO_GAZE)),
    irisLeft: Object.freeze(irisScale(irisLeft)),
    irisRight: Object.freeze(irisScale(irisRight)),
    earLeft: Object.freeze(pose(earLeft)),
    earRight: Object.freeze(pose(earRight)),
    tail: Object.freeze(positionOffset(tail)),
    eyebrowLeft: Object.freeze(pose(eyebrowLeft)),
    eyebrowRight: Object.freeze(pose(eyebrowRight)),
    upperLidLeft: Object.freeze(pose(upperLidLeft)),
    upperLidRight: Object.freeze(pose(upperLidRight)),
    lowerLidLeft: Object.freeze(pose(lowerLidLeft)),
    lowerLidRight: Object.freeze(pose(lowerLidRight)),
    oscillation: oscillation(oscillationValue, ZERO_OSCILLATION),
  });
}

function clonePreset(value) {
  return {
    eyeOpen: value.eyeOpen,
    mouth: { ...value.mouth },
    head: { ...value.head },
    gaze: { ...value.gaze },
    irisLeft: { ...value.irisLeft },
    irisRight: { ...value.irisRight },
    earLeft: { ...value.earLeft },
    earRight: { ...value.earRight },
    tail: { ...value.tail },
    eyebrowLeft: { ...value.eyebrowLeft },
    eyebrowRight: { ...value.eyebrowRight },
    upperLidLeft: { ...value.upperLidLeft },
    upperLidRight: { ...value.upperLidRight },
    lowerLidLeft: { ...value.lowerLidLeft },
    lowerLidRight: { ...value.lowerLidRight },
    oscillation: cloneOscillation(value.oscillation),
  };
}

function mergePreset(base, patch = {}) {
  return preset({
    eyeOpen: unitInterval(patch.eyeOpen, base.eyeOpen),
    mouth: mouthExpression(patch.mouth, base.mouth),
    head: pose(patch.head, base.head),
    gaze: gaze(patch.gaze, base.gaze),
    irisLeft: irisScale(patch.irisLeft, base.irisLeft),
    irisRight: irisScale(patch.irisRight, base.irisRight),
    earLeft: pose(patch.earLeft, base.earLeft),
    earRight: pose(patch.earRight, base.earRight),
    tail: positionOffset(patch.tail, base.tail),
    eyebrowLeft: pose(patch.eyebrowLeft, base.eyebrowLeft),
    eyebrowRight: pose(patch.eyebrowRight, base.eyebrowRight),
    upperLidLeft: pose(patch.upperLidLeft, base.upperLidLeft),
    upperLidRight: pose(patch.upperLidRight, base.upperLidRight),
    lowerLidLeft: pose(patch.lowerLidLeft, base.lowerLidLeft),
    lowerLidRight: pose(patch.lowerLidRight, base.lowerLidRight),
    oscillation: oscillation(patch.oscillation, base.oscillation),
  });
}

function assertSupportedEmotion(emotion) {
  const value = typeof emotion === 'string' ? emotion.trim() : '';
  if (!AVATAR_EMOTIONS.includes(value)) {
    throw new RangeError(`Unsupported emotion preset: ${String(emotion)}`);
  }
  return value;
}

/**
 * Renderer-local default expression presets. These low-level numbers are deliberately
 * not part of the shared Avatar API: callers only send an emotion name.
 *
 * Runtime tuning uses per-renderer copies exposed through get/set/resetEmotionPreset().
 * The exported constant always remains the immutable authored default set.
 *
 * eyeOpen is normalized [0, 1] where 0 is fully closed and 1 is normal open.
 * head x/y are normalized avatar-frame offsets, gaze is normalized [-1, 1],
 * iris scale is a relative multiplier, and facial/ear/tail offsets are CSS px /
 * degrees relative to authored transforms.
 */
export const SIMPLE_PNG_EMOTION_PRESETS = Object.freeze({
  neutral: preset({ oscillation: NEUTRAL_OSCILLATION_DEFAULTS }),
  happy: preset({
    eyeOpen: 0,
    mouth: { curveScale: 2, widthScale: 0.76 },
    head: { x: 0.02, y: -0.003, rotation: 5.3 },
    gaze: { x: 0, y: -0.04 },
    irisLeft: { scale: 1 },
    irisRight: { scale: 1 },
    earLeft: { x: 0, y: -9.2, rotation: 18 },
    earRight: { x: -2.4, y: -16, rotation: -23.5 },
    tail: { x: 0, y: 0 },
    eyebrowLeft: { x: 0, y: -1.8, rotation: -2 },
    eyebrowRight: { x: 0, y: -1.8, rotation: 2 },
    upperLidLeft: { x: 0, y: 1.2, rotation: 0 },
    upperLidRight: { x: 0, y: 1.2, rotation: 0 },
    lowerLidLeft: { x: 0, y: -1, rotation: 0 },
    lowerLidRight: { x: 0, y: -1, rotation: 0 },
    oscillation: HAPPY_OSCILLATION_DEFAULTS,
  }),
  surprised: preset({
    eyeOpen: 1,
    mouth: { curveScale: 0, widthScale: 1.4 },
    head: { x: 0.026, y: -0.006, rotation: 8 },
    gaze: { x: 0, y: -0.12 },
    irisLeft: { scale: 0.8 },
    irisRight: { scale: 0.8 },
    earLeft: { x: 0, y: -8.2, rotation: 21.5 },
    earRight: { x: 0, y: -15.7, rotation: -27.5 },
    tail: { x: 0, y: 0 },
    eyebrowLeft: { x: 0, y: -5, rotation: -16 },
    eyebrowRight: { x: 0, y: -4, rotation: -11 },
    upperLidLeft: { x: 0, y: -1.2, rotation: 0 },
    upperLidRight: { x: 0, y: -1.2, rotation: 0 },
    lowerLidLeft: { x: 0, y: 0.6, rotation: 0 },
    lowerLidRight: { x: 0, y: 0.6, rotation: 0 },
    oscillation: SURPRISED_OSCILLATION_DEFAULTS,
  }),
  curious: preset({
    eyeOpen: 0.87,
    mouth: { curveScale: -0.25, widthScale: 1 },
    head: { x: 0.055, y: 0.009, rotation: 16.5 },
    gaze: { x: 0.12, y: -0.02 },
    irisLeft: { scale: 1 },
    irisRight: { scale: 1 },
    earLeft: { x: 0, y: 0, rotation: 0 },
    earRight: { x: 0, y: 0, rotation: 0 },
    tail: { x: 0, y: 0 },
    eyebrowLeft: { x: 0, y: -2.8, rotation: -4 },
    eyebrowRight: { x: 0, y: 0.7, rotation: 3 },
    upperLidLeft: { x: 0, y: -0.5, rotation: 0 },
    upperLidRight: { x: 0, y: 0.5, rotation: 0 },
    lowerLidLeft: { x: 0, y: 0, rotation: 0 },
    lowerLidRight: { x: 0, y: 0, rotation: 0 },
    oscillation: CURIOUS_OSCILLATION_DEFAULTS,
  }),
  sad: preset({
    eyeOpen: 0.67,
    mouth: { curveScale: -1, widthScale: 0.88 },
    head: { x: 0, y: 0.005, rotation: -1.4 },
    gaze: { x: 0, y: 0.12 },
    irisLeft: { scale: 1 },
    irisRight: { scale: 1 },
    earLeft: { x: 0, y: 0, rotation: 0 },
    earRight: { x: 0, y: 0, rotation: 0 },
    tail: { x: 0, y: 0 },
    eyebrowLeft: { x: 0, y: -0.8, rotation: 8 },
    eyebrowRight: { x: 0, y: -0.8, rotation: 8 },
    upperLidLeft: { x: 0, y: 1, rotation: 0 },
    upperLidRight: { x: 0, y: 1, rotation: 0 },
    lowerLidLeft: { x: 0, y: 0, rotation: 0 },
    lowerLidRight: { x: 0, y: 0, rotation: 0 },
    oscillation: SAD_OSCILLATION_DEFAULTS,
  }),
});

const FACIAL_PARTS = Object.freeze({
  eyebrowLeft: 'eyebrow_l',
  eyebrowRight: 'eyebrow_r',
  upperLidLeft: 'eye_l_upper_lid',
  upperLidRight: 'eye_r_upper_lid',
  lowerLidLeft: 'eye_l_lower_lid',
  lowerLidRight: 'eye_r_lower_lid',
});
const AUXILIARY_PARTS = Object.freeze({
  irisLeft: 'eye_l_iris',
  irisRight: 'eye_r_iris',
  earLeft: 'ear_l',
  earRight: 'ear_r',
  tail: 'tail',
});
const EAR_POSE_PART_KEYS = Object.freeze(['earLeft', 'earRight']);
const POSITION_OFFSET_PART_KEYS = Object.freeze(['tail']);
const IRIS_SCALE_PART_KEYS = Object.freeze(['irisLeft', 'irisRight']);
const BASELINE_FACIAL_PART_KEYS = Object.freeze([
  'eyebrowLeft',
  'eyebrowRight',
  'lowerLidLeft',
  'lowerLidRight',
]);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function stableNumber(value) {
  return Number(value.toFixed(6));
}

function findPart(root, partId) {
  if (!root) return null;
  if (root.dataset?.partId === partId) return root;
  for (const child of root.children ?? []) {
    const found = findPart(child, partId);
    if (found) return found;
  }
  return null;
}

function appendPose(baseTransform, poseValue) {
  const x = stableNumber(Number(poseValue?.x) || 0);
  const y = stableNumber(Number(poseValue?.y) || 0);
  const rotation = stableNumber(Number(poseValue?.rotation) || 0);
  if (x === 0 && y === 0 && rotation === 0) return baseTransform;
  return `${baseTransform} translate(${x}px, ${y}px) rotate(${rotation}deg)`;
}

function prependPositionOffset(baseTransform, offsetValue) {
  const x = stableNumber(Number(offsetValue?.x) || 0);
  const y = stableNumber(Number(offsetValue?.y) || 0);
  if (x === 0 && y === 0) return baseTransform;
  // CSS transform functions apply to geometry from right to left. Prefixing the
  // emotion translation keeps its px amount in the parent coordinate space,
  // so authored ear/tail rotation or scale cannot magnify/rotate the offset.
  return `translate(${x}px, ${y}px) ${baseTransform}`;
}

function composeEarPose(baseTransform, poseValue) {
  const x = stableNumber(Number(poseValue?.x) || 0);
  const y = stableNumber(Number(poseValue?.y) || 0);
  const rotation = stableNumber(Number(poseValue?.rotation) || 0);
  const rotatedTransform = rotation === 0
    ? baseTransform
    : `${baseTransform} rotate(${rotation}deg)`;
  if (x === 0 && y === 0) return rotatedTransform;
  // Keep x/y in parent pixels while applying emotion rotation inside the authored
  // ear transform. This makes rotation additive to the authored angle without
  // disturbing secondary motion's individual CSS translate/rotate properties.
  return `translate(${x}px, ${y}px) ${rotatedTransform}`;
}

function appendScale(baseTransform, scaleValue) {
  const scale = stableNumber(Number(scaleValue?.scale) || 1);
  if (scale === 1) return baseTransform;
  return `${baseTransform} scale(${scale})`;
}

function configureEmotionHeadLayerSize(node, headPart, modelSize) {
  node.style.boxSizing = 'content-box';
  node.style.transformBox = 'content-box';
  if (headPart?.width == null) {
    node.style.width = '0px';
    node.style.paddingRight = `${modelSize.width}px`;
  } else {
    node.style.width = `${headPart.width}px`;
  }
  if (headPart?.height == null) {
    node.style.height = '0px';
    node.style.paddingBottom = `${modelSize.height}px`;
  } else {
    node.style.height = `${headPart.height}px`;
  }
}

/**
 * High-level emotion adapter for the Simple PNG renderer stack.
 *
 * Composition / priority rules:
 * 1. explicit headX/headY/headRotation remain exclusively on `head_root`, owned
 *    by SimplePngRenderer. Emotion head offset is applied on a dedicated child
 *    wrapper so its transition never delays explicit/manual head updates.
 * 2. emotion gaze is an additive bias on gazeX/gazeY and is clamped to [-1, 1];
 *    GazeSimplePngRenderer remains the sole owner of iris translation/masking.
 * 3. blink remains the sole owner of the physical closure transform. Emotion
 *    contributes a renderer-local baseline eyeOpen value, which is composed with
 *    transient blink input before the blink renderer runs. Emotion may also add a
 *    small pose to the upper-lid node after blink has rendered its closure.
 *    Lower lids are emotion-owned renderer-local poses and are rebuilt from the
 *    authored baseline on every applyState call.
 * 4. emotion eyebrow/lower-lid transforms are always rebuilt from the authored
 *    baseline on every applyState call, so neutral cannot retain stale offsets.
 * 5. emotion-head wrapper, eyebrow, and lower-lid emotion changes use a short
 *    CSS transition. Upper lids keep blink's transition ownership; gaze keeps
 *    Gaze renderer's transition ownership.
 * 6. iris size, ear position/rotation, and tail position are rebuilt from authored
 *    transforms. Gaze keeps CSS individual translate ownership for irises, while
 *    secondary motion keeps CSS individual translate/rotate ownership for ears and tail.
 * 7. breathing and idle/speaking head motion remain additive layers outside the
 *    emotion preset: emotion never starts/stops or overwrites those animations.
 */
export class EmotionSimplePngRenderer extends SpeakingHeadMotionSimplePngRenderer {
  #facialBaseTransforms = new Map();
  #bodyNodes = new Map();
  #neutralSharedAccessoryNodes = new Map();
  #neutralBodySelection = null;
  #nameTagDrawingNodes = new Map();
  #selectedNameTagDrawing = null;
  #facialNodes = new Map();
  #auxiliaryBaseTransforms = new Map();
  #auxiliaryNodes = new Map();
  #document;
  #headNode = null;
  #emotionHeadNode = null;
  #modelSize = null;
  #emotionTransitionMs;
  #emotionPresets = new Map(
    AVATAR_EMOTIONS.map((emotion) => [emotion, SIMPLE_PNG_EMOTION_PRESETS[emotion]]),
  );
  #currentPreset = SIMPLE_PNG_EMOTION_PRESETS.neutral;

  constructor({
    emotionTransitionMs = DEFAULT_EMOTION_TRANSITION_MS,
    documentRef = typeof globalThis.document !== 'undefined' ? globalThis.document : null,
    ...rendererOptions
  } = {}) {
    super({ documentRef, ...rendererOptions });
    this.#document = documentRef;
    this.#emotionTransitionMs = nonNegativeFinite(emotionTransitionMs, 'emotionTransitionMs');
  }

  mount(options) {
    super.mount(options);
    const output = this.getOutputElement();
    this.#headNode = findPart(output, 'head_root');
    for (const partId of BODY_VARIANT_PART_IDS) {
      const node = findPart(output, partId);
      if (node) this.#bodyNodes.set(partId, node);
    }
    this.#neutralSharedAccessoryNodes.clear();
    for (const partId of NEUTRAL_SHARED_ACCESSORY_PART_IDS) {
      const node = findPart(output, partId);
      if (node) this.#neutralSharedAccessoryNodes.set(partId, node);
    }
    this.#neutralBodySelection = readNeutralBodySelection(options?.model?.layout?.parts);
    // Each drawing is an ordinary independently authored image part. The neutral
    // instance is under name_tag; emotion instances inherit their body image.
    this.#nameTagDrawingNodes.clear();
    for (const part of options?.model?.layout?.parts ?? []) {
      if (!/^name_tag_draw[1-9][0-9]*(?:_(?:happy|surprised|curious|sad))?$/.test(part.id)) continue;
      const node = findPart(output, part.id);
      if (node) this.#nameTagDrawingNodes.set(part.id, node);
    }
    this.#selectedNameTagDrawing = this.#nameTagDrawingNodes.has('name_tag_draw1')
      ? 'name_tag_draw1'
      : [...this.#nameTagDrawingNodes.keys()].find((id) => /^name_tag_draw[1-9][0-9]*$/.test(id)) ?? null;
    this.#applyNameTagDrawingVisibility();
    this.#applyEmotionBodyVisibility('neutral');
    this.#modelSize = {
      width: Number(options?.model?.width),
      height: Number(options?.model?.height),
    };
    this.#emotionHeadNode = this.#createEmotionHeadLayer(options?.model);
    for (const [key, partId] of Object.entries(FACIAL_PARTS)) {
      const node = findPart(output, partId);
      if (!node) continue;
      this.#facialNodes.set(key, node);
      if (BASELINE_FACIAL_PART_KEYS.includes(key)) {
        this.#facialBaseTransforms.set(key, node.style.transform || '');
      }
    }
    for (const [key, partId] of Object.entries(AUXILIARY_PARTS)) {
      const node = findPart(output, partId);
      if (!node) continue;
      this.#auxiliaryNodes.set(key, node);
      this.#auxiliaryBaseTransforms.set(key, node.style.transform || '');
    }
    this.#applyEmotionTransitionStyles();
    return this;
  }

  getEmotionPreset(emotion) {
    const resolvedEmotion = assertSupportedEmotion(emotion);
    return clonePreset(
      this.#emotionPresets.get(resolvedEmotion) ?? SIMPLE_PNG_EMOTION_PRESETS[resolvedEmotion],
    );
  }

  getEmotionPresets() {
    return Object.fromEntries(
      AVATAR_EMOTIONS.map((emotion) => [emotion, this.getEmotionPreset(emotion)]),
    );
  }

  setEmotionPreset(emotion, patch = {}) {
    const resolvedEmotion = assertSupportedEmotion(emotion);
    const current = this.#emotionPresets.get(resolvedEmotion)
      ?? SIMPLE_PNG_EMOTION_PRESETS[resolvedEmotion];
    const next = mergePreset(current, patch);
    this.#emotionPresets.set(resolvedEmotion, next);
    return clonePreset(next);
  }

  resetEmotionPreset(emotion) {
    const resolvedEmotion = assertSupportedEmotion(emotion);
    const next = SIMPLE_PNG_EMOTION_PRESETS[resolvedEmotion];
    this.#emotionPresets.set(resolvedEmotion, next);
    return clonePreset(next);
  }

  resetEmotionPresets() {
    for (const emotion of AVATAR_EMOTIONS) {
      this.#emotionPresets.set(emotion, SIMPLE_PNG_EMOTION_PRESETS[emotion]);
    }
    return this.getEmotionPresets();
  }

  getEmotionTransitionMs() {
    return this.#emotionTransitionMs;
  }

  setEmotionTransitionMs(value) {
    this.#emotionTransitionMs = nonNegativeFinite(value, 'emotionTransitionMs');
    this.#applyEmotionTransitionStyles();
    return this.#emotionTransitionMs;
  }

  applyState(state) {
    const resolvedEmotion = normalizeEmotion(state?.emotion);
    const selectedPreset = this.#emotionPresets.get(resolvedEmotion)
      ?? SIMPLE_PNG_EMOTION_PRESETS.neutral;
    this.#currentPreset = selectedPreset;

    const sourceBlink = clamp(Number(state?.blink) || 0, 0, 1);
    const eyeOpen = unitInterval(selectedPreset.eyeOpen, 1);
    const emotionClosure = 1 - eyeOpen;
    const effectiveBlink = clamp(emotionClosure + (eyeOpen * sourceBlink), 0, 1);

    const effectiveState = {
      ...state,
      emotion: resolvedEmotion,
      blink: effectiveBlink,
      gazeX: clamp((Number(state?.gazeX) || 0) + selectedPreset.gaze.x, -1, 1),
      gazeY: clamp((Number(state?.gazeY) || 0) + selectedPreset.gaze.y, -1, 1),
    };

    this.setMouthExpression(selectedPreset.mouth);
    super.applyState(effectiveState);
    this.#applyEmotionBodyVisibility(resolvedEmotion);
    this.#applyEmotionHeadPreset(selectedPreset);
    this.#applyFacialPreset(selectedPreset);
    this.#applyAuxiliaryPreset(selectedPreset);

    const output = this.getOutputElement();
    if (output) {
      output.dataset.emotion = resolvedEmotion;
      output.dataset.emotionPreset = resolvedEmotion;
      output.dataset.emotionEyeOpen = String(eyeOpen);
      output.dataset.emotionMouthCurveScale = String(selectedPreset.mouth.curveScale);
      output.dataset.emotionMouthWidthScale = String(selectedPreset.mouth.widthScale);
      output.dataset.emotionBodyPart = this.#resolveEmotionBodyPartId(resolvedEmotion);
    }
  }

  setBlinkTuning(patch) {
    const result = super.setBlinkTuning(patch);
    this.#applyUpperLidPreset(this.#currentPreset);
    return result;
  }

  setBlinkWarpTuning(patch) {
    const result = super.setBlinkWarpTuning(patch);
    this.#applyUpperLidPreset(this.#currentPreset);
    return result;
  }

  resetBlinkWarpTuning() {
    const result = super.resetBlinkWarpTuning();
    this.#applyUpperLidPreset(this.#currentPreset);
    return result;
  }

  destroy() {
    this.#facialBaseTransforms.clear();
    this.#facialNodes.clear();
    this.#auxiliaryBaseTransforms.clear();
    this.#auxiliaryNodes.clear();
    this.#bodyNodes.clear();
    this.#neutralSharedAccessoryNodes.clear();
    this.#nameTagDrawingNodes.clear();
    this.#selectedNameTagDrawing = null;
    this.#emotionHeadNode = null;
    this.#headNode = null;
    this.#modelSize = null;
    this.#currentPreset = SIMPLE_PNG_EMOTION_PRESETS.neutral;
    super.destroy();
  }

  getNameTagDrawing() {
    return this.#selectedNameTagDrawing;
  }

  // Future MCP/UI entry point; deliberately not wired to an external tool yet.
  setNameTagDrawing(partId) {
    if (!this.#nameTagDrawingNodes.has(partId) || !/^name_tag_draw[1-9][0-9]*$/.test(partId)) {
      throw new RangeError(`unknown name tag drawing: ${partId}`);
    }
    this.#selectedNameTagDrawing = partId;
    this.#applyNameTagDrawingVisibility();
    return partId;
  }

  #applyNameTagDrawingVisibility() {
    for (const [partId, node] of this.#nameTagDrawingNodes) {
      const baseId = partId.replace(/_(?:happy|surprised|curious|sad)$/, '');
      node.style.display = baseId === this.#selectedNameTagDrawing ? '' : 'none';
    }
  }

  #resolveEmotionBodyPartId(emotion) {
    return resolveBodyPartIdForEmotion(
      (partId) => this.#bodyNodes.has(partId),
      emotion,
      this.#neutralBodySelection,
    );
  }

  #applyEmotionBodyVisibility(emotion) {
    const activePartId = this.#resolveEmotionBodyPartId(emotion);
    for (const [partId, node] of this.#bodyNodes) {
      node.style.display = partId === activePartId ? '' : 'none';
    }
    const showSharedAccessories = shouldShowNeutralSharedAccessories(activePartId);
    for (const node of this.#neutralSharedAccessoryNodes.values()) {
      node.style.display = showSharedAccessories ? '' : 'none';
    }
    return activePartId;
  }

  #createEmotionHeadLayer(model) {
    if (!this.#headNode || !this.#document || !this.#modelSize) return null;
    const node = this.#document.createElement('div');
    const headPart = model?.layout?.parts?.find((part) => part.id === 'head_root') ?? null;
    node.dataset.emotionHeadRoot = 'true';
    node.style.position = 'absolute';
    node.style.left = '0';
    node.style.top = '0';
    node.style.transformOrigin = headPart?.transformOrigin ?? '50% 50%';
    node.style.overflow = 'visible';
    node.style.transform = NEUTRAL_EMOTION_HEAD_TRANSFORM;
    configureEmotionHeadLayerSize(node, headPart, this.#modelSize);

    const existingChildren = [...(this.#headNode.children ?? [])];
    for (const child of existingChildren) {
      this.#headNode.removeChild(child);
      node.appendChild(child);
    }
    this.#headNode.appendChild(node);
    return node;
  }

  #applyEmotionTransitionStyles() {
    const duration = `${this.#emotionTransitionMs}ms`;
    const nodes = [
      this.#emotionHeadNode,
      ...BASELINE_FACIAL_PART_KEYS.map((key) => this.#facialNodes.get(key)),
    ];
    for (const node of nodes) {
      if (!node) continue;
      node.style.transitionProperty = 'transform';
      node.style.transitionDuration = duration;
      node.style.transitionTimingFunction = 'ease-out';
    }
  }

  #applyEmotionHeadPreset(selectedPreset) {
    if (!this.#emotionHeadNode || !this.#modelSize) return;
    const x = stableNumber((Number(selectedPreset?.head?.x) || 0) * this.#modelSize.width);
    const y = stableNumber((Number(selectedPreset?.head?.y) || 0) * this.#modelSize.height);
    const rotation = stableNumber(Number(selectedPreset?.head?.rotation) || 0);
    this.#emotionHeadNode.style.transform = `translate(${x}px, ${y}px) rotate(${rotation}deg)`;
  }

  #applyFacialPreset(selectedPreset) {
    for (const key of BASELINE_FACIAL_PART_KEYS) {
      const node = this.#facialNodes.get(key);
      if (!node) continue;
      const baseTransform = this.#facialBaseTransforms.get(key) ?? '';
      node.style.transform = appendPose(baseTransform, selectedPreset[key]);
    }
    this.#applyUpperLidPreset(selectedPreset);
  }

  #applyAuxiliaryPreset(selectedPreset) {
    for (const key of EAR_POSE_PART_KEYS) {
      const node = this.#auxiliaryNodes.get(key);
      if (!node) continue;
      const baseTransform = this.#auxiliaryBaseTransforms.get(key) ?? '';
      node.style.transform = composeEarPose(baseTransform, selectedPreset[key]);
    }
    for (const key of POSITION_OFFSET_PART_KEYS) {
      const node = this.#auxiliaryNodes.get(key);
      if (!node) continue;
      const baseTransform = this.#auxiliaryBaseTransforms.get(key) ?? '';
      node.style.transform = prependPositionOffset(baseTransform, selectedPreset[key]);
    }
    for (const key of IRIS_SCALE_PART_KEYS) {
      const node = this.#auxiliaryNodes.get(key);
      if (!node) continue;
      const baseTransform = this.#auxiliaryBaseTransforms.get(key) ?? '';
      node.style.transform = appendScale(baseTransform, selectedPreset[key]);
    }
  }

  #applyUpperLidPreset(selectedPreset) {
    // Base SimplePngRenderer may recompute upper-lid transforms not only from
    // applyState(), but also from public blink tuning APIs used by the demo.
    // Always append the currently active emotion to that fresh blink transform.
    for (const key of ['upperLidLeft', 'upperLidRight']) {
      const node = this.#facialNodes.get(key);
      if (!node) continue;
      node.style.transform = appendPose(node.style.transform || '', selectedPreset[key]);
    }
  }
}

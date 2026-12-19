import { EmotionSimplePngRenderer } from './EmotionSimplePngRenderer.js';

const DEFAULT_ENABLED = true;
const MAX_FRAME_DELTA_MS = 50;
const FOLLOWER_RESYNC_GAP_MS = 250;
const NEUTRAL_TRANSLATE = '';
const NEUTRAL_ROTATE = '';

const GROUP_DEFINITIONS = Object.freeze({
  nameTag: Object.freeze({
    source: 'body',
    partIds: Object.freeze([
      'lanyard', 'lanyard_l', 'lanyard_r',
      'name_tag', 'name_tag_l', 'name_tag_r',
    ]),
  }),
  ear: Object.freeze({
    source: 'head',
    partIds: Object.freeze(['ear_l', 'ear_r']),
  }),
  hair: Object.freeze({
    source: 'head',
    partIds: Object.freeze([
      'hair_front_layer', 'hair_front', 'hair_back',
      'flower', 'flower_l', 'flower_r',
      'leaf', 'leaf_l', 'leaf_r',
    ]),
  }),
  tail: Object.freeze({
    source: 'body',
    partIds: Object.freeze(['tail_root', 'tail', 'tail_body', 'tail_tip']),
  }),
});

const DEFAULT_GROUP_TUNING = Object.freeze({
  nameTag: Object.freeze({ amplitude: 0.9, damping: 0.8, delayMs: 170 }),
  ear: Object.freeze({ amplitude: 0.72, damping: 0.82, delayMs: 125 }),
  hair: Object.freeze({ amplitude: 0.58, damping: 0.86, delayMs: 105 }),
  tail: Object.freeze({
    amplitude: 1.0,
    damping: 0.62,
    delayMs: 220,
    idleRotationAmplitude: 0.9,
    idlePeriodMs: 3200,
  }),
});

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be a finite number`);
  return number;
}

function nonNegative(value, label) {
  const number = finite(value, label);
  if (number < 0) throw new TypeError(`${label} must be a non-negative finite number`);
  return number;
}

function positive(value, label) {
  const number = finite(value, label);
  if (number <= 0) throw new TypeError(`${label} must be a positive finite number`);
  return number;
}

function unitInterval(value, label) {
  const number = finite(value, label);
  if (number < 0 || number > 1) throw new RangeError(`${label} must be between 0 and 1`);
  return number;
}

function stableNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) < 0.000001) return 0;
  return Number(number.toFixed(6));
}

function clonePose(pose) {
  return { x: pose.x, y: pose.y, rotation: pose.rotation };
}

function zeroPose() {
  return { x: 0, y: 0, rotation: 0 };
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

function findByDataset(root, key, expected = 'true') {
  if (!root) return null;
  if (root.dataset?.[key] === expected) return root;
  for (const child of root.children ?? []) {
    const found = findByDataset(child, key, expected);
    if (found) return found;
  }
  return null;
}

function isDescendantOf(node, ancestor) {
  let current = node?.parentNode ?? null;
  while (current) {
    if (current === ancestor) return true;
    current = current.parentNode ?? null;
  }
  return false;
}

function findTopLevelTargets(root, ids) {
  const candidates = ids.map((id) => findPart(root, id)).filter(Boolean);
  return candidates.filter((node) => !candidates.some(
    (other) => other !== node && isDescendantOf(node, other),
  ));
}

function parseLayerTransform(value) {
  const match = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px\s*\)\s*rotate\(\s*(-?[\d.]+)deg\s*\)/.exec(
    String(value ?? ''),
  );
  if (!match) return zeroPose();
  return { x: Number(match[1]), y: Number(match[2]), rotation: Number(match[3]) };
}

function parseIndividualTranslate(value) {
  const match = /^\s*(-?[\d.]+)(?:px)?(?:\s+(-?[\d.]+)(?:px)?)?\s*$/.exec(String(value ?? ''));
  if (!match) return { x: 0, y: 0 };
  return { x: Number(match[1]) || 0, y: Number(match[2]) || 0 };
}

function normalizeGroup(name, current, patch = {}) {
  if (!patch || typeof patch !== 'object') {
    throw new TypeError(`secondaryMotion.groups.${name} must be an object`);
  }
  const merged = { ...current, ...patch };
  const normalized = {
    amplitude: nonNegative(merged.amplitude, `secondaryMotion.groups.${name}.amplitude`),
    damping: unitInterval(merged.damping, `secondaryMotion.groups.${name}.damping`),
    delayMs: positive(merged.delayMs, `secondaryMotion.groups.${name}.delayMs`),
  };
  if (name === 'tail') {
    normalized.idleRotationAmplitude = nonNegative(
      merged.idleRotationAmplitude,
      'secondaryMotion.groups.tail.idleRotationAmplitude',
    );
    normalized.idlePeriodMs = positive(
      merged.idlePeriodMs,
      'secondaryMotion.groups.tail.idlePeriodMs',
    );
  }
  return normalized;
}

function createDefaultTuning() {
  return {
    enabled: DEFAULT_ENABLED,
    groups: Object.fromEntries(
      Object.entries(DEFAULT_GROUP_TUNING).map(([name, tuning]) => [name, { ...tuning }]),
    ),
  };
}

function cloneTuning(tuning) {
  const groups = Object.fromEntries(
    Object.entries(tuning.groups).map(([name, value]) => [name, Object.freeze({ ...value })]),
  );
  return Object.freeze({ enabled: tuning.enabled, groups: Object.freeze(groups) });
}

function lerp(current, target, alpha) {
  return current + ((target - current) * alpha);
}

/**
 * Final Simple PNG renderer layer that adds lightweight delayed motion to loose
 * character parts. It intentionally uses CSS individual translate/rotate on
 * leaf parts, leaving authored `transform`, blink/gaze, breathing, emotion and
 * head-motion ownership untouched.
 *
 * A long RAF gap is treated as a suspension/resume boundary rather than real
 * simulated motion. The upstream idle head pose advances on absolute RAF time,
 * so integrating only the clamped 50ms delta after a long stall would create a
 * synthetic follower/source gap and an unwanted secondary-motion kick. Gap
 * frames first neutralize rendered offsets, then resync followers on the next
 * secondary frame so upstream RAF callbacks have had a chance to publish their
 * post-gap pose regardless of callback registration order.
 *
 * Each part group follows an observed body/head pose through a bounded lerp.
 * The rendered secondary offset is the difference between the delayed follower
 * and the current source pose, so a source that stops always converges back to
 * the authored neutral transform. No frame adds onto the previous DOM transform,
 * which prevents cumulative drift during long sessions.
 */
export class SecondaryMotionSimplePngRenderer extends EmotionSimplePngRenderer {
  #enabled;
  #groups;
  #requestAnimationFrame;
  #cancelAnimationFrame;
  #targets = new Map();
  #followers = new Map();
  #offsets = new Map();
  #modelSize = null;
  #lastState = null;
  #frameHandle = null;
  #lastFrameAt = null;
  #startedAt = null;
  #resyncPending = false;
  #running = false;
  #generation = 0;

  constructor({
    secondaryMotionEnabled = DEFAULT_ENABLED,
    secondaryMotionTuning = null,
    requestAnimationFrameRef = typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : null,
    cancelAnimationFrameRef = typeof globalThis.cancelAnimationFrame === 'function'
      ? globalThis.cancelAnimationFrame.bind(globalThis)
      : null,
    ...rendererOptions
  } = {}) {
    super({ requestAnimationFrameRef, cancelAnimationFrameRef, ...rendererOptions });
    const defaults = createDefaultTuning();
    this.#enabled = Boolean(secondaryMotionEnabled);
    this.#groups = defaults.groups;
    if (secondaryMotionTuning) {
      const patch = secondaryMotionTuning;
      if (patch.enabled != null) this.#enabled = Boolean(patch.enabled);
      for (const name of Object.keys(GROUP_DEFINITIONS)) {
        if (patch.groups?.[name]) {
          this.#groups[name] = normalizeGroup(name, this.#groups[name], patch.groups[name]);
        }
      }
    }
    this.#requestAnimationFrame = typeof requestAnimationFrameRef === 'function'
      ? requestAnimationFrameRef
      : null;
    this.#cancelAnimationFrame = typeof cancelAnimationFrameRef === 'function'
      ? cancelAnimationFrameRef
      : null;
  }

  mount(options) {
    super.mount(options);
    const width = positive(options?.model?.width, 'model.width');
    const height = positive(options?.model?.height, 'model.height');
    this.#modelSize = { width, height };
    this.#collectTargets();
    this.#resetSimulation();
    if (this.#enabled) this.#startSecondaryMotion();
    return this;
  }

  applyState(state) {
    super.applyState(state);
    this.#lastState = state ? { ...state } : null;
    if (this.#enabled) this.#startSecondaryMotion();
  }

  getSecondaryMotionTuning() {
    return cloneTuning({ enabled: this.#enabled, groups: this.#groups });
  }

  setSecondaryMotionTuning(patch = {}) {
    if (!patch || typeof patch !== 'object') {
      throw new TypeError('secondaryMotionTuning must be an object');
    }

    // Validate the entire proposed patch first. This keeps a failed combined
    // update from partially toggling enabled state or mutating one group while
    // another group is invalid.
    const nextEnabled = patch.enabled != null ? Boolean(patch.enabled) : this.#enabled;
    const nextGroups = { ...this.#groups };
    for (const name of Object.keys(GROUP_DEFINITIONS)) {
      if (patch.groups?.[name]) {
        nextGroups[name] = normalizeGroup(name, this.#groups[name], patch.groups[name]);
      }
    }

    this.#enabled = nextEnabled;
    this.#groups = nextGroups;
    if (this.#enabled) {
      this.#resetSimulation();
      this.#startSecondaryMotion();
    } else {
      this.#stopSecondaryMotion({ reset: true });
    }
    return this.getSecondaryMotionTuning();
  }

  resetSecondaryMotionTuning() {
    const defaults = createDefaultTuning();
    this.#enabled = defaults.enabled;
    this.#groups = defaults.groups;
    this.#resetSimulation();
    this.#startSecondaryMotion();
    return this.getSecondaryMotionTuning();
  }

  isSecondaryMotionRunning() {
    return this.#running;
  }

  destroy() {
    this.#stopSecondaryMotion({ reset: true });
    this.#targets.clear();
    this.#followers.clear();
    this.#offsets.clear();
    this.#modelSize = null;
    this.#lastState = null;
    super.destroy();
  }

  #collectTargets() {
    this.#targets.clear();
    const root = this.getOutputElement();
    for (const [name, definition] of Object.entries(GROUP_DEFINITIONS)) {
      const nodes = findTopLevelTargets(root, definition.partIds);
      if (nodes.length > 0) this.#targets.set(name, nodes);
    }
  }

  #resetSimulation() {
    this.#followers.clear();
    this.#offsets.clear();
    this.#lastFrameAt = null;
    this.#startedAt = null;
    this.#resyncPending = false;
    this.#clearPartTransforms();
  }

  #startSecondaryMotion() {
    if (
      this.#running
      || !this.#enabled
      || this.#targets.size === 0
      || !this.#requestAnimationFrame
    ) return false;
    this.#running = true;
    this.#lastFrameAt = null;
    this.#startedAt = null;
    const generation = ++this.#generation;
    this.#scheduleFrame(generation);
    return true;
  }

  #stopSecondaryMotion({ reset = false } = {}) {
    const wasRunning = this.#running;
    this.#running = false;
    this.#generation += 1;
    this.#lastFrameAt = null;
    this.#startedAt = null;
    this.#resyncPending = false;
    if (this.#frameHandle != null && this.#cancelAnimationFrame) {
      this.#cancelAnimationFrame(this.#frameHandle);
    }
    this.#frameHandle = null;
    if (reset) this.#resetSimulation();
    return wasRunning;
  }

  #scheduleFrame(generation) {
    this.#frameHandle = this.#requestAnimationFrame((timestamp) => {
      this.#onAnimationFrame(timestamp, generation);
    });
  }

  #onAnimationFrame(timestamp, generation) {
    if (!this.#running || generation !== this.#generation || !this.#enabled) return;
    const time = Number.isFinite(timestamp) ? timestamp : 0;
    if (this.#lastFrameAt == null) this.#lastFrameAt = time;
    if (this.#startedAt == null) this.#startedAt = time;
    const rawDeltaMs = Math.max(0, time - this.#lastFrameAt);
    const deltaMs = Math.min(MAX_FRAME_DELTA_MS, rawDeltaMs);
    this.#lastFrameAt = time;
    const elapsedMs = Math.max(0, time - this.#startedAt);

    const sourcePoses = {
      body: this.#readBodyPose(),
      head: this.#readHeadPose(),
    };

    const longGap = rawDeltaMs > FOLLOWER_RESYNC_GAP_MS;

    if (this.#resyncPending) {
      for (const [name, definition] of Object.entries(GROUP_DEFINITIONS)) {
        const nodes = this.#targets.get(name);
        if (!nodes?.length) continue;
        const source = sourcePoses[definition.source];
        const neutral = zeroPose();
        this.#followers.set(name, clonePose(source));
        this.#offsets.set(name, neutral);
        this.#applyGroupOffset(name, neutral, elapsedMs);
      }
      // If another long gap happened before this deferred sync, keep one more
      // resync pending so a later-running upstream RAF can publish that gap's pose.
      this.#resyncPending = longGap;
      this.onSecondaryMotionFrameComplete(elapsedMs);
      this.#scheduleFrame(generation);
      return;
    }

    if (longGap) {
      // Do not bind followers to sourcePoses yet: an upstream absolute-time RAF
      // may be registered after this loop and still needs to publish its post-gap
      // pose. Neutralize the visible secondary offset now, then resync next frame.
      this.#resyncPending = true;
      for (const name of Object.keys(GROUP_DEFINITIONS)) {
        const nodes = this.#targets.get(name);
        if (!nodes?.length) continue;
        const neutral = zeroPose();
        this.#offsets.set(name, neutral);
        this.#applyGroupOffset(name, neutral, elapsedMs);
      }
      this.onSecondaryMotionFrameComplete(elapsedMs);
      this.#scheduleFrame(generation);
      return;
    }

    for (const [name, definition] of Object.entries(GROUP_DEFINITIONS)) {
      const nodes = this.#targets.get(name);
      if (!nodes?.length) continue;
      const tuning = this.#groups[name];
      const source = sourcePoses[definition.source];
      const previousFollower = this.#followers.get(name);
      if (!previousFollower) {
        this.#followers.set(name, clonePose(source));
        this.#offsets.set(name, zeroPose());
        this.#applyGroupOffset(name, zeroPose(), elapsedMs);
        continue;
      }

      const delayAlpha = 1 - Math.exp(-deltaMs / Math.max(1, tuning.delayMs));
      const follower = {
        x: lerp(previousFollower.x, source.x, delayAlpha),
        y: lerp(previousFollower.y, source.y, delayAlpha),
        rotation: lerp(previousFollower.rotation, source.rotation, delayAlpha),
      };
      this.#followers.set(name, follower);

      const desired = {
        x: (follower.x - source.x) * tuning.amplitude,
        y: (follower.y - source.y) * tuning.amplitude,
        rotation: (follower.rotation - source.rotation) * tuning.amplitude,
      };
      const previousOffset = this.#offsets.get(name) ?? zeroPose();
      const decayMs = Math.max(12, tuning.delayMs * (1.2 - (0.9 * tuning.damping)));
      const dampingAlpha = 1 - Math.exp(-deltaMs / decayMs);
      const offset = {
        x: lerp(previousOffset.x, desired.x, dampingAlpha),
        y: lerp(previousOffset.y, desired.y, dampingAlpha),
        rotation: lerp(previousOffset.rotation, desired.rotation, dampingAlpha),
      };
      this.#offsets.set(name, offset);
      this.#applyGroupOffset(name, offset, elapsedMs);
    }

    this.onSecondaryMotionFrameComplete(elapsedMs);
    this.#scheduleFrame(generation);
  }

  // Overridable composition point, called once per RAF tick after every
  // target node across every group has received this frame's offset (unlike
  // `applySecondaryNodeOffset`, which fires once per node, mid-tick). Use
  // this when a consumer's computation spans multiple nodes at once (e.g.
  // reading one part's rotation to derive another's), since reading node
  // state from inside the per-node hook can observe a mix of this tick's and
  // the previous tick's values depending on node/group iteration order.
  onSecondaryMotionFrameComplete(elapsedMs) {}

  #readBodyPose() {
    const root = this.getOutputElement();
    const body = findPart(root, 'body_root');
    const breathing = parseIndividualTranslate(body?.style?.translate);
    return {
      x: breathing.x,
      y: breathing.y,
      rotation: Number(this.#lastState?.bodyRotation) || 0,
    };
  }

  #readHeadPose() {
    const root = this.getOutputElement();
    const head = findPart(root, 'head_root');
    const breathing = parseIndividualTranslate(head?.style?.translate);
    const headMotion = parseLayerTransform(findByDataset(root, 'headMotionRoot')?.style?.transform);
    const emotionHead = parseLayerTransform(findByDataset(root, 'emotionHeadRoot')?.style?.transform);
    return {
      x: ((Number(this.#lastState?.headX) || 0) * (this.#modelSize?.width ?? 0))
        + breathing.x + headMotion.x + emotionHead.x,
      y: ((Number(this.#lastState?.headY) || 0) * (this.#modelSize?.height ?? 0))
        + breathing.y + headMotion.y + emotionHead.y,
      rotation: (Number(this.#lastState?.headRotation) || 0)
        + headMotion.rotation + emotionHead.rotation,
    };
  }

  #applyGroupOffset(name, offset, elapsedMs) {
    const nodes = this.#targets.get(name) ?? [];
    const tuning = this.#groups[name];
    let idleRotation = 0;
    if (name === 'tail' && tuning.idleRotationAmplitude > 0) {
      const phase = (elapsedMs / tuning.idlePeriodMs) * Math.PI * 2;
      idleRotation = Math.sin(phase) * tuning.idleRotationAmplitude;
    }
    const groupOffset = {
      x: offset.x,
      y: offset.y,
      rotation: offset.rotation + idleRotation,
    };
    for (const node of nodes) {
      this.applySecondaryNodeOffset(node, name, groupOffset, elapsedMs);
      node.dataset.secondaryMotionGroup = name;
    }
    const root = this.getOutputElement();
    if (root) root.dataset.secondaryMotion = 'true';
  }

  // Overridable composition point: called once per target node, per frame,
  // synchronously inside this renderer's own single RAF tick (never from a
  // second, independently-scheduled RAF loop). Subclasses that add further
  // additive motion on the same translate/rotate properties (e.g. the
  // self-driven part oscillation layer) can override this to add their own
  // contribution to `offset` before delegating to this base implementation,
  // which guarantees deterministic composition order regardless of which
  // layer's RAF callback happened to register first.
  applySecondaryNodeOffset(node, groupName, offset, elapsedMs) {
    node.style.translate = `${stableNumber(offset.x)}px ${stableNumber(offset.y)}px`;
    node.style.rotate = `${stableNumber(offset.rotation)}deg`;
  }

  #clearPartTransforms() {
    for (const nodes of this.#targets.values()) {
      for (const node of nodes) {
        node.style.translate = NEUTRAL_TRANSLATE;
        node.style.rotate = NEUTRAL_ROTATE;
        delete node.dataset.secondaryMotionGroup;
      }
    }
    const root = this.getOutputElement();
    if (root) delete root.dataset.secondaryMotion;
  }
}

import { SecondaryMotionSimplePngRenderer } from './SecondaryMotionSimplePngRenderer.js';
import { normalizeEmotion } from '../avatar-state.js';
import { samplePingPongOscillator } from '../osc/ping-pong-oscillator.js';

const TAIL_PART_IDS = Object.freeze(['tail_root', 'tail', 'tail_body', 'tail_tip']);
const OSCILLATION_PART_IDS = Object.freeze({
  earLeft: 'ear_l',
  earRight: 'ear_r',
  flower: 'flower',
});
const POSITIONABLE_PARTS = Object.freeze(['earLeft', 'earRight', 'tail']);
const ZERO_CONTRIBUTION = Object.freeze({ angle: 0, dx: 0, dy: 0 });

function stableNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) < 0.000001) return 0;
  return Number(number.toFixed(6));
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

function isDescendantOf(node, ancestor) {
  let current = node?.parentNode ?? null;
  while (current) {
    if (current === ancestor) return true;
    current = current.parentNode ?? null;
  }
  return false;
}

// Duplicated from SecondaryMotionSimplePngRenderer's identical private helper:
// that class keeps its group/target bookkeeping fully private, so there is no
// shared export to reuse. Multiple authored tail part shapes (a single `tail`
// image, or a split tail_root/tail_body/tail_tip chain) must each only be
// counted once, at their outermost authored node.
function findTopLevelNodes(root, ids) {
  const candidates = ids.map((id) => findPart(root, id)).filter(Boolean);
  return candidates.filter((node) => !candidates.some(
    (other) => other !== node && isDescendantOf(node, other),
  ));
}

/**
 * Self-driven reciprocating ("ping-pong") motion layer for the per-emotion
 * `oscillation` preset fields owned by EmotionSimplePngRenderer (left ear /
 * right ear / flower / tail).
 *
 * This layer never maintains a second, independently-scheduled RAF loop that
 * races against SecondaryMotionSimplePngRenderer's own loop. Instead:
 *
 * - While secondary motion is running, this class overrides
 *   `applySecondaryNodeOffset()` (called synchronously, once per target node,
 *   from inside secondary motion's own single RAF tick) to add this frame's
 *   oscillator sample to secondary's offset *before* delegating to the base
 *   writer. Composition order is therefore guaranteed by a single function
 *   call graph, never by which of two independent RAF registrations happens
 *   to fire first -- so toggling secondary motion off/on, or re-tuning it,
 *   cannot cause the oscillation contribution to be silently clobbered or
 *   applied out of order.
 * - While secondary motion is stopped/disabled, nothing calls
 *   `applySecondaryNodeOffset()`, so this layer runs its own minimal RAF loop
 *   that writes the oscillator sample directly (composed with a zero base),
 *   keeping ear/flower/tail oscillation alive even with secondary motion off.
 *   That own loop immediately stands down the instant secondary motion starts
 *   running again, handing composition back to the hook above.
 *
 * Every written value is this frame's *absolute* sample (never a read-modify
 * write against the DOM's previous value), computed from scratch from an
 * absolute elapsed-time clock per part. This prevents the cumulative drift
 * that a read-current-value-and-add approach would produce whenever the
 * other contributor's write is skipped for a frame (disabled, OFF, or a
 * mid-session reconfiguration).
 *
 * Phase anchors are per-part and only reset when that part's current emotion
 * actually changes (tracked across repeated applyState calls for the *same*
 * emotion, which an idle loop issues constantly), when its authored
 * start/end/duration/enabled values are edited (detected via a cheap signature
 * compare), or on destroy -- never merely because applyState() ran again.
 */
export class PartOscillationSimplePngRenderer extends SecondaryMotionSimplePngRenderer {
  #enabled;
  #requestAnimationFrame;
  #cancelAnimationFrame;
  #earNodes = { earLeft: null, earRight: null };
  #flowerNode = null;
  #tailNodes = [];
  #currentEmotion = null;
  #anchors = new Map();
  #signatures = new Map();
  #startedAt = null;
  #frameHandle = null;
  #running = false;
  #generation = 0;
  // Virtual phase clock: `elapsedMs` arrives from two different, independently
  // reset time bases (SecondaryMotion's own RAF clock via
  // applySecondaryNodeOffset, or this class's own fallback RAF clock via
  // #onFrame), and the active basis can switch mid-session whenever secondary
  // motion is toggled off/on. Composing the raw elapsedMs directly into phase
  // anchors would make the oscillator phase jump or pause for one tick at every
  // switch, because the new basis's clock restarts near zero. This virtual
  // clock stays continuous across basis switches by detecting the backward
  // jump in the raw elapsedMs stream and absorbing it into a running offset,
  // so the sampled phase only ever resets when the part's own config actually
  // changes (handled separately via #signatures), never merely because the
  // producer driving the tick changed.
  #lastVirtualElapsedMs = null;
  #lastProducer = null;
  #producerOffsetMs = 0;
  // Set explicitly by setSecondaryMotionTuning()/resetSecondaryMotionTuning()
  // below: those calls can reset SecondaryMotion's internal elapsed-time
  // basis to ~0 *without* this class's producer tag ever changing away from
  // `'secondary'` (secondary stays enabled throughout a mid-session re-tune).
  // A raw-elapsedMs-decrease heuristic would also fire on this signal, but it
  // would equally misfire on a test/harness deliberately replaying an
  // out-of-order timestamp through the *same*, never-reset producer loop, so
  // the resync is driven by this explicit flag instead of inferred from the
  // timestamp stream.
  #pendingProducerResync = false;

  constructor({
    // Global kill switch for this layer, mirroring every other independently
    // toggleable motion layer in this renderer stack (idleHeadMotionEnabled,
    // secondaryMotionEnabled, ...). Existing callers/tests that need a fully
    // deterministic, motion-free baseline for an unrelated feature can disable
    // this one layer without having to zero out every per-emotion preset.
    partOscillationEnabled = true,
    requestAnimationFrameRef = typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : null,
    cancelAnimationFrameRef = typeof globalThis.cancelAnimationFrame === 'function'
      ? globalThis.cancelAnimationFrame.bind(globalThis)
      : null,
    ...rendererOptions
  } = {}) {
    super({ requestAnimationFrameRef, cancelAnimationFrameRef, ...rendererOptions });
    this.#enabled = Boolean(partOscillationEnabled);
    this.#requestAnimationFrame = typeof requestAnimationFrameRef === 'function'
      ? requestAnimationFrameRef
      : null;
    this.#cancelAnimationFrame = typeof cancelAnimationFrameRef === 'function'
      ? cancelAnimationFrameRef
      : null;
  }

  mount(options) {
    super.mount(options);
    const root = this.getOutputElement();
    this.#earNodes = {
      earLeft: findPart(root, OSCILLATION_PART_IDS.earLeft),
      earRight: findPart(root, OSCILLATION_PART_IDS.earRight),
    };
    this.#flowerNode = findPart(root, OSCILLATION_PART_IDS.flower);
    this.#tailNodes = findTopLevelNodes(root, TAIL_PART_IDS);
    this.#syncOwnLoop();
    return this;
  }

  applyState(state) {
    super.applyState(state);
    const nextEmotion = normalizeEmotion(state?.emotion);
    if (nextEmotion !== this.#currentEmotion) {
      this.#currentEmotion = nextEmotion;
      this.#anchors.clear();
      this.#signatures.clear();
    }
    this.#syncOwnLoop();
  }

  setSecondaryMotionTuning(patch = {}) {
    const result = super.setSecondaryMotionTuning(patch);
    this.#pendingProducerResync = true;
    this.#syncOwnLoop();
    return result;
  }

  resetSecondaryMotionTuning() {
    const result = super.resetSecondaryMotionTuning();
    this.#pendingProducerResync = true;
    this.#syncOwnLoop();
    return result;
  }

  isPartOscillationRunning() {
    return this.#enabled && this.#hasTargets() && (this.#running || this.isSecondaryMotionRunning());
  }

  getPartOscillationEnabled() {
    return this.#enabled;
  }

  setPartOscillationEnabled(enabled) {
    this.#enabled = Boolean(enabled);
    this.#anchors.clear();
    this.#signatures.clear();
    if (!this.#enabled) this.#resetOwnNodeStyles();
    this.#syncOwnLoop();
    return this.#enabled;
  }

  destroy() {
    this.#stop();
    this.#earNodes = { earLeft: null, earRight: null };
    this.#flowerNode = null;
    this.#tailNodes = [];
    this.#anchors.clear();
    this.#signatures.clear();
    this.#currentEmotion = null;
    this.#lastVirtualElapsedMs = null;
    this.#lastProducer = null;
    this.#producerOffsetMs = 0;
    this.#pendingProducerResync = false;
    super.destroy();
  }

  // Overridden hook from SecondaryMotionSimplePngRenderer: called once per
  // target node, synchronously inside secondary motion's own RAF tick, so
  // this frame's oscillator sample composes on top of secondary's offset
  // deterministically, with no independent RAF ordering involved.
  applySecondaryNodeOffset(node, groupName, offset, elapsedMs) {
    const part = this.#partForNode(node);
    if (!part) {
      super.applySecondaryNodeOffset(node, groupName, offset, elapsedMs);
      return;
    }
    const { angle, dx, dy } = this.#oscillationValueFor(part, elapsedMs, 'secondary');
    super.applySecondaryNodeOffset(node, groupName, {
      x: offset.x + dx,
      y: offset.y + dy,
      rotation: offset.rotation + angle,
    }, elapsedMs);
  }

  #partForNode(node) {
    if (node === this.#earNodes.earLeft) return 'earLeft';
    if (node === this.#earNodes.earRight) return 'earRight';
    if (node === this.#flowerNode) return 'flower';
    if (this.#tailNodes.includes(node)) return 'tail';
    return null;
  }

  #hasTargets() {
    return Boolean(
      this.#earNodes.earLeft || this.#earNodes.earRight || this.#flowerNode || this.#tailNodes.length > 0,
    );
  }

  // See the `#lastVirtualElapsedMs`/`#producerOffsetMs` field comments: keeps
  // the phase clock continuous across a producer-basis switch (secondary tick
  // <-> own fallback-loop tick), each of which resets its own elapsedMs near
  // zero independently. The offset is recomputed whenever `producer` identity
  // changes from the previous call, and whenever `#pendingProducerResync` was
  // set by setSecondaryMotionTuning()/resetSecondaryMotionTuning() -- those
  // can reset SecondaryMotion's internal `#startedAt` to null while this hook
  // keeps being called with the same literal `'secondary'` producer tag, so a
  // producer-identity check alone cannot see that restart. Once computed at a
  // switch/restart, the same offset keeps applying to every subsequent call
  // until the next one.
  #toVirtualElapsedMs(elapsedMs, producer) {
    const producerChanged = this.#lastProducer != null && producer !== this.#lastProducer;
    const producerRestarted = !producerChanged && this.#lastProducer === producer
      && this.#pendingProducerResync;
    if (producerChanged || producerRestarted) {
      this.#producerOffsetMs = this.#lastVirtualElapsedMs - elapsedMs;
    }
    this.#pendingProducerResync = false;
    this.#lastProducer = producer;
    const virtualElapsedMs = elapsedMs + this.#producerOffsetMs;
    this.#lastVirtualElapsedMs = virtualElapsedMs;
    return virtualElapsedMs;
  }

  #oscillationValueFor(part, elapsedMs, producer) {
    if (!this.#enabled) return ZERO_CONTRIBUTION;
    const emotion = this.#currentEmotion ?? 'neutral';
    const config = this.getEmotionPreset(emotion)?.oscillation?.[part];
    const virtualElapsedMs = this.#toVirtualElapsedMs(elapsedMs, producer);
    if (!config?.enabled) {
      this.#anchors.delete(part);
      this.#signatures.delete(part);
      return ZERO_CONTRIBUTION;
    }

    const signature = JSON.stringify(config);
    if (this.#signatures.get(part) !== signature) {
      this.#signatures.set(part, signature);
      this.#anchors.set(part, virtualElapsedMs);
    }
    const anchorMs = this.#anchors.get(part) ?? virtualElapsedMs;
    const localElapsedMs = virtualElapsedMs - anchorMs;

    const angle = samplePingPongOscillator({
      startValue: config.startAngle,
      endValue: config.endAngle,
      durationMs: config.durationMs,
      elapsedMs: localElapsedMs,
    });
    const withPosition = POSITIONABLE_PARTS.includes(part);
    const dx = withPosition
      ? samplePingPongOscillator({
        startValue: config.startX,
        endValue: config.endX,
        durationMs: config.durationMs,
        elapsedMs: localElapsedMs,
      })
      : 0;
    const dy = withPosition
      ? samplePingPongOscillator({
        startValue: config.startY,
        endValue: config.endY,
        durationMs: config.durationMs,
        elapsedMs: localElapsedMs,
      })
      : 0;
    return { angle, dx, dy };
  }

  // Own fallback RAF loop, active only while secondary motion is not running
  // (so there is no `applySecondaryNodeOffset` hook call to ride on). Writes
  // this frame's absolute oscillator sample directly, composed with a zero
  // base -- never a read-modify-write against the node's previous style.
  #syncOwnLoop() {
    const shouldRun = this.#enabled && this.#hasTargets()
      && !this.isSecondaryMotionRunning() && Boolean(this.#requestAnimationFrame);
    if (shouldRun) this.#start(); else this.#stop();
  }

  #start() {
    if (this.#running) return false;
    this.#running = true;
    this.#startedAt = null;
    const generation = ++this.#generation;
    this.#schedule(generation);
    return true;
  }

  #stop() {
    if (!this.#running) return;
    this.#running = false;
    this.#generation += 1;
    this.#startedAt = null;
    if (this.#frameHandle != null && this.#cancelAnimationFrame) {
      this.#cancelAnimationFrame(this.#frameHandle);
    }
    this.#frameHandle = null;
  }

  #schedule(generation) {
    this.#frameHandle = this.#requestAnimationFrame((timestamp) => {
      this.#onFrame(timestamp, generation);
    });
  }

  #onFrame(timestamp, generation) {
    if (!this.#running || generation !== this.#generation) return;
    if (this.isSecondaryMotionRunning()) {
      // Secondary motion resumed between this frame being scheduled and now
      // (e.g. setSecondaryMotionTuning({ enabled: true }) ran on this same
      // tick): stand down and let applySecondaryNodeOffset take over so the
      // same part is never written by two independent loops at once.
      this.#stop();
      return;
    }
    const time = Number.isFinite(timestamp) ? timestamp : 0;
    if (this.#startedAt == null) this.#startedAt = time;
    const elapsedMs = Math.max(0, time - this.#startedAt);
    this.#writeOwnFrame(elapsedMs);
    this.onOwnOscillationFrameComplete(elapsedMs);
    this.#schedule(generation);
  }

  // Overridable composition point, called once per own-loop RAF tick after
  // every target node has received this frame's oscillator sample (mirrors
  // `onSecondaryMotionFrameComplete` on the base class). See that method's
  // comment: use this instead of `onOwnOscillationNode` when a consumer's
  // computation spans multiple nodes at once.
  onOwnOscillationFrameComplete(elapsedMs) {}

  #writeOwnFrame(elapsedMs) {
    this.#writeOwnNodes([this.#earNodes.earLeft].filter(Boolean), 'earLeft', elapsedMs);
    this.#writeOwnNodes([this.#earNodes.earRight].filter(Boolean), 'earRight', elapsedMs);
    this.#writeOwnNodes([this.#flowerNode].filter(Boolean), 'flower', elapsedMs);
    this.#writeOwnNodes(this.#tailNodes, 'tail', elapsedMs);
  }

  #writeOwnNodes(nodes, part, elapsedMs) {
    if (!nodes.length) return;
    const { angle, dx, dy } = this.#oscillationValueFor(part, elapsedMs, 'own');
    const withPosition = POSITIONABLE_PARTS.includes(part);
    for (const node of nodes) {
      node.style.rotate = `${stableNumber(angle)}deg`;
      if (withPosition) {
        node.style.translate = `${stableNumber(dx)}px ${stableNumber(dy)}px`;
      }
      this.onOwnOscillationNode(node, part, elapsedMs);
    }
  }

  // Overridable composition point for this class's own fallback RAF loop
  // (active only while secondary motion is not running), mirroring
  // `applySecondaryNodeOffset` above: called once per target node,
  // synchronously, right after this frame's absolute oscillator sample has
  // been written to the node. Downstream consumer layers (ear/tail pivot
  // relocation, accessory root-to-tip warp) that need to react to this node's
  // rotate/translate the moment it is produced -- rather than racing it with
  // a second, independently-scheduled RAF loop of their own -- should
  // override this alongside `applySecondaryNodeOffset` so both producer paths
  // feed the same synchronous consumer call.
  onOwnOscillationNode(node, part, elapsedMs) {}

  #resetOwnNodeStyles() {
    if (this.isSecondaryMotionRunning()) return;
    const nodes = [this.#earNodes.earLeft, this.#earNodes.earRight, this.#flowerNode, ...this.#tailNodes]
      .filter(Boolean);
    for (const node of nodes) {
      node.style.rotate = '';
      node.style.translate = '';
    }
  }
}

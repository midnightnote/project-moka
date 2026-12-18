// Pure state machine for the Moka body: ownership lease + generation + bounded commands.
// No Electron / network / fs here. The host injects `emit(command)` (-> renderer) and timers.
// Safety model: every accepted command gets a monotonically increasing generation. `stop` (and an
// interrupting speak) bumps it; a request that carries a stale `expectedGeneration` is rejected, and the
// renderer additionally ignores commands whose generation is older than the newest one it has seen.
import { LIMITS, EMOTIONS, MOTIONS, sanitizeText } from './limits.js';
import { normalizeOneShotMotion } from '../../aituber/src/motion/one-shot-motion.js';

export class MokaError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; this.extra = extra; }
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// `motion` on moka_speak/moka_set_emotion:
//   omitted        -> undefined on the emitted command: the renderer leaves any playing motion alone
//                     (pose) / a new speech still replaces the previous utterance's motion (speak).
//   'none'         -> explicit stop of the one-shot motion.
//   nod/tilt/bounce-> legacy CSS animation (unchanged).
//   {type,...}     -> finite jump/clone/shake via the shared aituber/src sampler, strictly validated
//                     (own keys only, real finite numbers, bounded duration). Invalid -> invalid_motion
//                     and nothing is emitted, so the current state is preserved.
function normalizeMotionArg(motion) {
  if (motion === undefined) return undefined;
  if (typeof motion === 'string') {
    if (!MOTIONS.includes(motion)) throw new MokaError('invalid_motion', `motion must be one of ${MOTIONS.join(',')} or a {type,width,speed,cycles} object`);
    return motion;
  }
  try {
    return normalizeOneShotMotion(motion);
  } catch (err) {
    throw new MokaError('invalid_motion', err.message);
  }
}

export function createMokaCore({
  emit = () => {}, now = () => Date.now(), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (h) => clearTimeout(h),
  getDisplay = () => ({ rendererReady: false, windowVisible: false }), getCharacter = () => ({}), version = '0.0.0',
} = {}) {
  let generation = 0;
  let owner = null;        // { clientId, leaseUntil }
  let speaking = null;     // { speechId, generation, text }
  let timer = null;
  let speechSeq = 0;
  const clients = new Map(); // clientId -> lastSeenMs (bounded; MCP connections come and go, the body keeps idling)
  // Client ids whose MCP connection already ended. A request from such an id that was still in flight when
  // the shim disconnected must not re-register it or start a new utterance. Bounded FIFO; shim ids are random per
  // process, so a legitimately new connection never reuses one.
  // Each tombstone records the monotonic disconnect sequence at which it was added; `evictedUpTo` is the highest
  // sequence pushed out of the FIFO. Together with `stopEpoch` they let a request be judged against the state at
  // its ADMISSION (control-server takes `admit()` before the body arrives), so FIFO churn or a stop that happens
  // while a body is still in flight can never resurrect an old utterance / registration (Codex P2,).
  const gone = new Map(); // clientId -> disconnectSeq
  const MAX_GONE = 64;
  let disconnectSeq = 0;
  let evictedUpTo = 0;
  let stopEpoch = 0;

  const clearHold = () => { if (timer != null) { clearTimer(timer); timer = null; } };
  const touch = (clientId) => {
    if (!LIMITS.clientIdPattern.test(clientId ?? '')) throw new MokaError('invalid_client', 'invalid client id');
    if (gone.has(clientId)) throw new MokaError('client_disconnected', 'this MCP connection already ended');
    if (!clients.has(clientId) && clients.size >= LIMITS.maxClients) {
      const oldest = [...clients.entries()].sort((a, b) => a[1] - b[1])[0][0];
      clients.delete(oldest);
    }
    clients.set(clientId, now());
  };
  // Admission check for body-changing commands. `ticket` is optional (direct core callers have no admission gap).
  const checkAdmission = (ticket) => {
    if (!ticket) return;
    if (ticket.stopEpoch !== stopEpoch) throw new MokaError('stopped_before_dispatch', 'a stop happened after this request was received', { generation });
    // ANY tombstone evicted after admission (whether its disconnect happened before or after admission) may have been
    // this client's: we can no longer tell -> fail closed (Codex P2 round 1 + round 2,).
    if (evictedUpTo !== ticket.evictedUpTo) throw new MokaError('client_disconnected', 'this MCP connection may have ended');
  };
  const leaseActive = () => owner && owner.leaseUntil > now();
  const checkGeneration = (expected) => {
    if (expected !== undefined && expected !== generation) {
      throw new MokaError('stale_generation', 'a newer command or stop superseded this request', { generation });
    }
  };
  const bump = () => { generation += 1; return generation; };
  // The hold timer owns a speechId, not a generation: pose/other commands may bump the generation while speech is on
  // screen. The clear gets a FRESH (monotonic) generation so the renderer's stale-drop never discards it, and carries
  // the speechId so the renderer clears only that very utterance (an old timer can never clear a newer speech).
  const finishSpeech = (speechId) => {
    if (!speaking || speaking.speechId !== speechId) return;
    speaking = null; timer = null; owner = null;
    emit({ type: 'clear', generation: bump(), speechId });
  };

  return {
    get generation() { return generation; },
    status() {
      return {
        app: 'moka-desktop-core', version, state: speaking ? 'speaking' : 'idle',
        generation, ownerActive: Boolean(leaseActive()), connectedClients: clients.size,
        display: getDisplay(),
        capabilities: { text: true, voice: false, personalMemory: false, officialDiary: false },
      };
    },
    characterGet() { return getCharacter(); },
    /** Snapshot taken when a request is admitted (before its body is read). Three integers; holds no per-client state. */
    admit() { return { stopEpoch, disconnectSeq, evictedUpTo }; },
    speak({ clientId, text, emotion = 'neutral', motion, holdMs = LIMITS.defaultHoldMs, interrupt = false, expectedGeneration, admission } = {}) {
      checkAdmission(admission);
      touch(clientId);
      checkGeneration(expectedGeneration);
      const line = sanitizeText(text);
      if (!line) throw new MokaError('invalid_text', 'text is empty after sanitising');
      if (!EMOTIONS.includes(emotion)) throw new MokaError('invalid_emotion', `emotion must be one of ${EMOTIONS.join(',')}`);
      const normalizedMotion = normalizeMotionArg(motion);
      const hold = clamp(Number.isFinite(holdMs) ? Math.trunc(holdMs) : LIMITS.defaultHoldMs, LIMITS.minHoldMs, LIMITS.maxHoldMs);
      if (leaseActive() && owner.clientId !== clientId && !interrupt) {
        throw new MokaError('busy', 'another AI client is speaking; retry later or pass interrupt=true', { generation });
      }
      clearHold();
      const gen = bump();
      speechSeq += 1;
      const speechId = `s${speechSeq}`;
      speaking = { speechId, generation: gen, text: line };
      owner = { clientId, leaseUntil: now() + hold + LIMITS.leaseGraceMs };
      emit({ type: 'speak', generation: gen, speechId, text: line, emotion, motion: normalizedMotion, holdMs: hold });
      timer = setTimer(() => finishSpeech(speechId), hold);
      return { accepted: true, speechId, generation: gen, text: line, holdMs: hold };
    },
    setEmotion({ clientId, emotion, gaze, motion, expectedGeneration, admission } = {}) {
      checkAdmission(admission);
      touch(clientId);
      checkGeneration(expectedGeneration);
      if (emotion !== undefined && !EMOTIONS.includes(emotion)) throw new MokaError('invalid_emotion', `emotion must be one of ${EMOTIONS.join(',')}`);
      const normalizedMotion = normalizeMotionArg(motion);
      if (leaseActive() && owner.clientId !== clientId) throw new MokaError('busy', 'another AI client owns the body right now', { generation });
      let g;
      if (gaze !== undefined) {
        if (!gaze || !Number.isFinite(gaze.x) || !Number.isFinite(gaze.y)) throw new MokaError('invalid_gaze', 'gaze needs finite x,y in [-1,1]');
        g = { x: clamp(gaze.x, -1, 1), y: clamp(gaze.y, -1, 1) };
      }
      const gen = bump();
      emit({ type: 'pose', generation: gen, emotion, gaze: g, motion: normalizedMotion });
      return { accepted: true, generation: gen, emotion: emotion ?? null, gaze: g ?? null, motion: normalizedMotion ?? 'none' }; // return shape unchanged (omitted reports 'none')
    },
    /** Safety valve: any client (and the tray) may stop. Invalidates in-flight work from every client. */
    stop({ clientId } = {}) {
      // A stop is always honoured, even one that arrives after its client disconnected (it must not re-register it).
      if (clientId !== undefined && !gone.has(clientId)) touch(clientId);
      clearHold();
      stopEpoch += 1;
      const gen = bump();
      speaking = null; owner = null;
      emit({ type: 'stop', generation: gen });
      return { stopped: true, generation: gen };
    },
    /**
     * MCP connection ended: release the connection registration only. An utterance this client already got
     * accepted keeps its ORIGINAL hold timer / lease (never extended) and auto-clears via finishSpeech, so a
     * short-lived stdio client (spawn -> moka_speak -> EOF) still shows the full holdMs. Explicit stop, another
     * client's interrupt and generation/speechId checks are unchanged. Idempotent; emits nothing.
     */
    disconnect(clientId) {
      if (typeof clientId !== 'string' || !LIMITS.clientIdPattern.test(clientId)) return;
      clients.delete(clientId);
      if (!gone.has(clientId)) {
        disconnectSeq += 1;
        gone.set(clientId, disconnectSeq);
        if (gone.size > MAX_GONE) {
          const [oldId, seq] = gone.entries().next().value;
          gone.delete(oldId);
          evictedUpTo = Math.max(evictedUpTo, seq);
        }
      }
    },
    destroy() { clearHold(); clients.clear(); gone.clear(); owner = null; speaking = null; },
  };
}

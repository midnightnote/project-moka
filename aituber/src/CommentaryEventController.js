import { gamePointToGaze } from './game-coordinate-to-gaze.js';

const START_BASELINE = Object.freeze({
  speaking: true,
  mouthOpen: 0,
  emotion: 'neutral',
  gazeX: 0,
  gazeY: 0,
});

const END_BASELINE = Object.freeze({
  speaking: false,
  mouthOpen: 0,
  emotion: 'neutral',
  gazeX: 0,
  gazeY: 0,
});

function assertAvatar(avatar) {
  if (!avatar || typeof avatar.setState !== 'function' || typeof avatar.getState !== 'function') {
    throw new TypeError('avatar must implement setState() and getState()');
  }
}

function eventObject(event) {
  return event && typeof event === 'object' && !Array.isArray(event) ? event : {};
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function normalizeGazeTarget(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.x !== 'number' || typeof value.y !== 'number') return null;
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  return Object.freeze({ x: value.x, y: value.y });
}

function gazePatch(event, context) {
  if (!hasOwn(event, 'gazeTarget')) return null;
  const target = normalizeGazeTarget(event.gazeTarget);
  if (!target || !context?.gameRect) return null;

  try {
    return gamePointToGaze(target, context.gameRect, {
      pointScale: context.pointScale ?? 1,
    });
  } catch {
    // A malformed/temporarily unavailable game geometry must not prevent valid
    // emotion or speaking state from being applied for the same commentary event.
    return null;
  }
}

function eventPatch(event, context) {
  const patch = {};
  if (hasOwn(event, 'emotion')) patch.emotion = event.emotion;
  const gaze = gazePatch(event, context);
  if (gaze) Object.assign(patch, gaze);
  return patch;
}

/**
 * Bridges renderer-independent ChatGPT commentary events to the shared Avatar API.
 *
 * Lifecycle:
 * 1. start(event): starts speaking from a neutral/centered baseline, then applies
 *    any valid high-level emotion/gaze fields supplied by the event.
 * 2. update(event): while a speech is active, applies only fields present and
 *    usable in the update. Updates after end() are ignored so a delayed event
 *    cannot reintroduce pose after the reset boundary.
 * 3. end(): stops speaking, closes the normalized mouth state, and resets
 *    emotion/gaze to neutral/center so a completed utterance cannot leak pose
 *    into the next one.
 *
 * `text` and future audio references intentionally remain event metadata for the
 * narration/voice layer. This controller never knows renderer part IDs, DOM/SVG,
 * eyebrow pixels, iris pixels, or head angles.
 */
export class CommentaryEventController {
  #avatar;
  #active = false;

  constructor({ avatar } = {}) {
    assertAvatar(avatar);
    this.#avatar = avatar;
  }

  start(event = {}, context = {}) {
    const payload = eventObject(event);
    const state = this.#avatar.setState({
      ...START_BASELINE,
      ...eventPatch(payload, context),
    });
    this.#active = true;
    return state;
  }

  update(event = {}, context = {}) {
    if (!this.#active) return this.#avatar.getState();
    const payload = eventObject(event);
    const patch = eventPatch(payload, context);
    if (Object.keys(patch).length === 0) return this.#avatar.getState();
    return this.#avatar.setState(patch);
  }

  end() {
    const state = this.#avatar.setState(END_BASELINE);
    this.#active = false;
    return state;
  }
}

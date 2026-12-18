import { DEFAULT_AVATAR_STATE, normalizeAvatarState } from './avatar-state.js';

const REQUIRED_RENDERER_METHODS = ['mount', 'applyState', 'destroy'];

function assertRenderer(renderer) {
  for (const method of REQUIRED_RENDERER_METHODS) {
    if (!renderer || typeof renderer[method] !== 'function') {
      throw new TypeError(`renderer must implement ${method}()`);
    }
  }
}

export class AvatarController {
  #renderer;
  #state = DEFAULT_AVATAR_STATE;
  #mounted = false;
  #ready = false;

  constructor({ renderer, initialState = DEFAULT_AVATAR_STATE }) {
    assertRenderer(renderer);
    this.#renderer = renderer;
    this.#state = normalizeAvatarState(initialState);
  }

  mount({ container, model }) {
    if (this.#mounted) throw new Error('AvatarController is already mounted');
    this.#renderer.mount({ container, model });
    this.#mounted = true;
    this.#ready = false;

    try {
      this.#renderer.applyState(this.#state);
      this.#ready = true;
    } catch (applyError) {
      try {
        this.#renderer.destroy();
      } catch (cleanupError) {
        // The renderer may still own resources. Keep #mounted=true so a caller
        // cannot remount or apply state, but can retry destroy() safely.
        throw new AggregateError(
          [applyError, cleanupError],
          'AvatarController failed to apply initial state and clean up renderer',
        );
      }
      this.#mounted = false;
      throw applyError;
    }

    return this;
  }

  setState(patch) {
    if (this.#mounted && !this.#ready) {
      throw new Error('AvatarController is not ready; destroy it before retrying');
    }

    const nextState = normalizeAvatarState(patch, this.#state);
    if (this.#mounted) this.#renderer.applyState(nextState);
    this.#state = nextState;
    return this.#state;
  }

  setEmotion(emotion) {
    return this.setState({ emotion });
  }

  getState() {
    return this.#state;
  }

  destroy() {
    if (!this.#mounted) return;
    this.#ready = false;
    this.#renderer.destroy();
    this.#mounted = false;
  }
}

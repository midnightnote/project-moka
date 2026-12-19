import { AvatarController, IdleBlinkController, SimplePngRenderer } from '../src/index.js';
import {
  DEFAULT_DEMO_BLINK_TIMING,
  normalizeDemoBlinkTiming,
  normalizeStateForModelRemount,
  parseEditorModelJson,
} from './demo-config.js';
import { createSvgMouthDemoModel } from './lip-sync-model.js';
import { watchRuntimeImageLoad } from './runtime-image-diagnostics.js';

const diag = window.__aituberDiag ?? {
  info() {},
  ok() {},
  fail() {},
  done() {},
};

diag.ok('demo.js module', 'module evaluated');

const stage = document.querySelector('#stage');
const stateOutput = document.querySelector('#state-output');
const blinkValueOutput = document.querySelector('#blink-value');
const autoBlinkToggle = document.querySelector('#auto-blink');
const autoBlinkIntervalLabel = document.querySelector('#auto-blink-interval-label');
const slowBlinkToggle = document.querySelector('#slow-blink');
const blinkOnceButton = document.querySelector('#blink-once');
const blinkMinIntervalInput = document.querySelector('#blink-min-interval');
const blinkMaxIntervalInput = document.querySelector('#blink-max-interval');
const blinkCloseMsInput = document.querySelector('#blink-close-ms');
const blinkHoldMsInput = document.querySelector('#blink-hold-ms');
const blinkOpenMsInput = document.querySelector('#blink-open-ms');
const blinkDoublePercentInput = document.querySelector('#blink-double-percent');
const blinkTimingApplyButton = document.querySelector('#blink-timing-apply');
const blinkTimingResetButton = document.querySelector('#blink-timing-reset');
const blinkTimingStatus = document.querySelector('#blink-timing-status');
const modelJsonInput = document.querySelector('#model-json-input');
const modelJsonApplyButton = document.querySelector('#model-json-apply');
const modelJsonStatus = document.querySelector('#model-json-status');

function describeError(error) {
  return error?.stack || error?.message || String(error);
}

function setInlineStatus(element, message, kind = 'ok') {
  if (!element) return;
  element.textContent = message;
  element.dataset.kind = kind;
}

let activeImageWatcher = null;

function watchRuntimeImages() {
  // A stale watcher from a previous runtime mount (lip-sync etc. remount the
  // stage) must never report against images that already left the DOM, so
  // cancel it before starting a new one.
  activeImageWatcher?.dispose();
  activeImageWatcher = null;

  const images = Array.from(stage.querySelectorAll('img'));
  if (images.length === 0) {
    diag.fail('renderer images', '0 img nodes after mount');
    return;
  }

  diag.ok('renderer images', `${images.length} img nodes after mount`);
  activeImageWatcher = watchRuntimeImageLoad(images, {
    describeImage: (image) => image.parentElement?.dataset?.partId || image.src || 'unknown',
    onDecoded: ({ total, failures }) => {
      if (failures.length > 0) {
        diag.fail('runtime image decode', `${total - failures.length}/${total} ok; ${failures.join(', ')}`);
      } else {
        diag.ok('runtime image decode', `${total}/${total} decoded`);
      }
    },
    onTimeout: ({ settledCount, total, pending }) => {
      diag.fail('runtime image timeout', `${settledCount}/${total} settled; pending=${pending.join(',')}`);
    },
  });
}

async function boot() {
  let avatar = null;
  let renderer = null;
  let blinkController = null;
  let currentModel = null;
  let effectiveTiming = normalizeDemoBlinkTiming().controllerTiming;

  try {
    if (!stage) throw new Error('#stage was not found');
    if (!stateOutput) throw new Error('#state-output was not found');

    function syncStateOutput(state) {
      stateOutput.textContent = JSON.stringify(state, null, 2);
      if (blinkValueOutput) blinkValueOutput.textContent = Number(state.blink).toFixed(2);
      const blinkSlider = document.querySelector('[data-state-key="blink"]');
      if (blinkSlider && document.activeElement !== blinkSlider) blinkSlider.value = String(state.blink);
      const emotionSelect = document.querySelector('[data-state-key="emotion"]');
      if (emotionSelect && document.activeElement !== emotionSelect) emotionSelect.value = state.emotion;
    }

    function updateState(patch) {
      const state = avatar.setState(patch);
      syncStateOutput(state);
      return state;
    }

    function readTimingForm() {
      return normalizeDemoBlinkTiming({
        minIntervalSec: blinkMinIntervalInput?.value,
        maxIntervalSec: blinkMaxIntervalInput?.value,
        closeMs: blinkCloseMsInput?.value,
        holdMs: blinkHoldMsInput?.value,
        openMs: blinkOpenMsInput?.value,
        doubleBlinkPercent: blinkDoublePercentInput?.value,
      });
    }

    function writeTimingForm(values) {
      if (blinkMinIntervalInput) blinkMinIntervalInput.value = String(values.minIntervalSec);
      if (blinkMaxIntervalInput) blinkMaxIntervalInput.value = String(values.maxIntervalSec);
      if (blinkCloseMsInput) blinkCloseMsInput.value = String(values.closeMs);
      if (blinkHoldMsInput) blinkHoldMsInput.value = String(values.holdMs);
      if (blinkOpenMsInput) blinkOpenMsInput.value = String(values.openMs);
      if (blinkDoublePercentInput) blinkDoublePercentInput.value = String(values.doubleBlinkPercent);
      if (autoBlinkIntervalLabel) autoBlinkIntervalLabel.textContent = `${values.minIntervalSec}〜${values.maxIntervalSec}秒`;
    }

    function getEffectiveTiming() {
      const normalized = readTimingForm();
      if (autoBlinkIntervalLabel) {
        autoBlinkIntervalLabel.textContent = `${normalized.minIntervalSec}〜${normalized.maxIntervalSec}秒`;
      }
      if (!slowBlinkToggle?.checked) return { normalized, controllerTiming: normalized.controllerTiming };
      return {
        normalized,
        controllerTiming: {
          ...normalized.controllerTiming,
          closeMs: 700,
          holdMs: 300,
          openMs: 700,
        },
      };
    }

    function createBlinkAvatarAdapter() {
      return {
        setState(patch) {
          if (Number.isFinite(patch?.blink)) {
            const currentBlink = Number(avatar.getState().blink) || 0;
            const transitionMs = patch.blink >= currentBlink
              ? effectiveTiming.closeMs
              : effectiveTiming.openMs;
            renderer.setBlinkTransitionMs(transitionMs);
          }
          return avatar.setState(patch);
        },
      };
    }

    function syncBlinkTuningControls() {
      const tuning = renderer.getBlinkTuning();
      for (const input of document.querySelectorAll('[data-blink-tuning]')) {
        const key = input.dataset.blinkTuning;
        const value = tuning[key];
        if (Number.isFinite(value)) input.value = String(value);
        const output = document.querySelector(`[data-blink-tuning-output="${key}"]`);
        if (output && Number.isFinite(value)) output.textContent = value.toFixed(1);
      }
    }

    function publishDebugHandles() {
      window.avatarDemo = avatar;
      window.blinkDemo = Object.freeze({
        get avatar() { return avatar; },
        get renderer() { return renderer; },
        get blinkController() { return blinkController; },
        get model() { return currentModel; },
        get autoBlinkEnabled() { return Boolean(autoBlinkToggle?.checked); },
        get slowBlinkEnabled() { return Boolean(slowBlinkToggle?.checked); },
        getTiming: readTimingForm,
        applyTiming: applyTimingFromForm,
        loadModelJson,
      });
    }

    function mountRuntime(model, {
      resumeAuto = false,
      initialState = null,
      timingOverride = null,
    } = {}) {
      // Every runtime mount must use the renderer-owned SVG mouth. character.json
      // intentionally keeps mouth.png for authoring, so normalize before destroying
      // the currently working runtime. If normalization fails, the old runtime stays.
      const runtimeModel = createSvgMouthDemoModel(model);

      // Validate/snapshot timing before destroying the current runtime. An invalid
      // un-applied form value must not tear down a working avatar during JSON import.
      const nextTiming = timingOverride ?? getEffectiveTiming().controllerTiming;

      blinkController?.destroy();
      avatar?.destroy();

      renderer = new SimplePngRenderer();
      avatar = new AvatarController({
        renderer,
        ...(initialState ? { initialState } : {}),
      }).mount({ container: stage, model: runtimeModel });
      currentModel = runtimeModel;
      stage.style.width = `${runtimeModel.width}px`;
      stage.style.height = `${runtimeModel.height}px`;

      effectiveTiming = nextTiming;
      blinkController = new IdleBlinkController({
        avatar: createBlinkAvatarAdapter(),
        timing: effectiveTiming,
      });
      renderer.setBlinkTransitionMs(effectiveTiming.closeMs);

      syncBlinkTuningControls();
      syncStateOutput(avatar.getState());
      publishDebugHandles();
      watchRuntimeImages();

      if (resumeAuto && autoBlinkToggle?.checked) blinkController.start();
    }

    function applyTimingFromForm() {
      try {
        const wasRunning = Boolean(blinkController?.isRunning());
        const { normalized, controllerTiming } = getEffectiveTiming();
        effectiveTiming = controllerTiming;
        if (blinkController) {
          if (wasRunning) blinkController.stop();
          blinkController.configure(controllerTiming);
          renderer.setBlinkTransitionMs(controllerTiming.closeMs);
          syncStateOutput(avatar.getState());
          if (wasRunning) blinkController.start();
        }
        setInlineStatus(
          blinkTimingStatus,
          slowBlinkToggle?.checked
            ? '設定を保存しました。スロー確認中は close/open 700ms・hold 300ms で一時再生します。'
            : `適用: ${normalized.minIntervalSec}〜${normalized.maxIntervalSec}秒 / close ${normalized.closeMs}ms / hold ${normalized.holdMs}ms / open ${normalized.openMs}ms / double ${normalized.doubleBlinkPercent}%`,
        );
        return normalized;
      } catch (error) {
        setInlineStatus(blinkTimingStatus, `timing適用失敗: ${error.message}`, 'error');
        throw error;
      }
    }

    function validateModelCanMount(model) {
      const runtimeModel = createSvgMouthDemoModel(model);
      const probeHost = document.createElement('div');
      const probeRenderer = new SimplePngRenderer();
      try {
        probeRenderer.mount({ container: probeHost, model: runtimeModel });
      } finally {
        probeRenderer.destroy();
      }
    }

    function loadModelJson(text) {
      // Resolve all fallible input validation before the currently working runtime
      // is destroyed. Preserve the old applied timing separately for rollback.
      const timingSnapshot = getEffectiveTiming().controllerTiming;
      const candidate = parseEditorModelJson(text);
      validateModelCanMount(candidate);
      const previousModel = currentModel;
      const previousTiming = effectiveTiming;
      const previousState = normalizeStateForModelRemount(avatar?.getState() ?? null);
      const wasRunning = Boolean(blinkController?.isRunning());
      try {
        mountRuntime(candidate, {
          resumeAuto: wasRunning,
          initialState: previousState,
          timingOverride: timingSnapshot,
        });
      } catch (error) {
        if (previousModel) {
          try {
            mountRuntime(previousModel, {
              resumeAuto: wasRunning,
              initialState: previousState,
              timingOverride: previousTiming,
            });
          } catch (recoveryError) {
            diag.fail('model recovery', describeError(recoveryError));
          }
        }
        throw error;
      }
      return candidate;
    }

    writeTimingForm(DEFAULT_DEMO_BLINK_TIMING);

    diag.info('character.json', 'fetch start');
    const response = await fetch('./character.json', { cache: 'no-store' });
    const contentType = response.headers.get('content-type') || 'unknown';
    if (!response.ok) {
      throw new Error(`character.json HTTP ${response.status} (${contentType})`);
    }
    diag.ok('character.json fetch', `HTTP ${response.status} ${contentType}`);

    const layout = await response.json();
    const partCount = Array.isArray(layout?.parts) ? layout.parts.length : 0;
    diag.ok('character.json parse', `${partCount} parts`);

    mountRuntime({ width: 340, height: 420, layout });
    diag.ok('renderer mount', `${stage.children.length} root child`);

    for (const input of document.querySelectorAll('[data-state-key]')) {
      input.addEventListener('input', () => {
        const key = input.dataset.stateKey;
        const value = input.type === 'checkbox'
          ? input.checked
          : key === 'emotion'
            ? input.value
            : Number(input.value);
        if (key === 'blink' && autoBlinkToggle?.checked) {
          autoBlinkToggle.checked = false;
          blinkController.stop({ reset: false });
        }
        if (key === 'blink') renderer.setBlinkTransitionMs(0);
        updateState({ [key]: value });
      });
    }

    for (const button of document.querySelectorAll('[data-blink-preset]')) {
      button.addEventListener('click', () => {
        if (autoBlinkToggle?.checked) {
          autoBlinkToggle.checked = false;
          blinkController.stop({ reset: false });
        }
        renderer.setBlinkTransitionMs(effectiveTiming.closeMs);
        updateState({ blink: Number(button.dataset.blinkPreset) });
      });
    }

    for (const input of document.querySelectorAll('[data-blink-tuning]')) {
      input.addEventListener('input', () => {
        const key = input.dataset.blinkTuning;
        renderer.setBlinkTuning({ [key]: Number(input.value) });
        updateState({ blink: avatar.getState().blink });
        const output = document.querySelector(`[data-blink-tuning-output="${key}"]`);
        if (output) output.textContent = Number(input.value).toFixed(1);
      });
    }

    slowBlinkToggle?.addEventListener('change', () => {
      try {
        applyTimingFromForm();
      } catch {
        // Status is rendered by applyTimingFromForm.
      }
    });

    blinkTimingApplyButton?.addEventListener('click', () => {
      try {
        applyTimingFromForm();
      } catch {
        // Status is rendered by applyTimingFromForm.
      }
    });

    blinkTimingResetButton?.addEventListener('click', () => {
      writeTimingForm(DEFAULT_DEMO_BLINK_TIMING);
      if (slowBlinkToggle) slowBlinkToggle.checked = false;
      try {
        applyTimingFromForm();
        setInlineStatus(blinkTimingStatus, 'デフォルトに戻しました。');
      } catch {
        // Defaults are validated by module tests; keep the status from the apply path if this ever fails.
      }
    });

    blinkOnceButton?.addEventListener('click', () => {
      blinkController.blinkOnce();
    });

    autoBlinkToggle?.addEventListener('change', () => {
      if (autoBlinkToggle.checked) {
        blinkController.start();
      } else {
        blinkController.stop();
        syncStateOutput(avatar.getState());
      }
    });

    modelJsonApplyButton?.addEventListener('click', () => {
      try {
        const candidate = loadModelJson(modelJsonInput?.value ?? '');
        setInlineStatus(modelJsonStatus, `JSONを反映しました: ${candidate.layout.parts.length} parts`);
      } catch (error) {
        setInlineStatus(modelJsonStatus, `JSON読込失敗: ${error.message}`, 'error');
      }
    });

    applyTimingFromForm();
    updateState({});
    if (autoBlinkToggle?.checked) blinkController.start();

    publishDebugHandles();
    diag.ok('boot', 'runtime initialized');
    diag.done();

    window.addEventListener('beforeunload', () => {
      blinkController?.destroy();
      avatar?.destroy();
    }, { once: true });
  } catch (error) {
    diag.fail('boot', describeError(error));
    if (stage) {
      stage.textContent = 'AITuber demo initialization failed. See diagnostics above.';
      stage.style.padding = '16px';
      stage.style.boxSizing = 'border-box';
      stage.style.color = '#a00';
      stage.style.fontSize = '14px';
    }
    try {
      blinkController?.destroy();
      avatar?.destroy();
    } catch (cleanupError) {
      diag.fail('cleanup', describeError(cleanupError));
    }
  }
}

boot();

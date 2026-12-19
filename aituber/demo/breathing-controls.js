const DEFAULT_BREATHING = Object.freeze({
  periodMs: 3600,
  scaleYAmplitude: 0.005,
  translateYAmplitude: 0.8,
});

const EMPHASIZED_BREATHING = Object.freeze({
  periodMs: 1800,
  scaleYAmplitude: 0.08,
  translateYAmplitude: 12,
});

function ensureBreathingControls() {
  const existing = document.querySelector('#breathing-controls');
  if (existing) return existing;

  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'breathing-controls';
  group.className = 'control-group';
  group.innerHTML = `
    <h3>Breathing preview</h3>
    <label>周期
      <input id="breathing-period-ms" type="range" min="500" max="8000" step="100" value="3600">
      <output id="breathing-period-value">3.6s</output>
    </label>
    <label>縦伸縮
      <input id="breathing-scale-y" type="range" min="0" max="0.2" step="0.001" value="0.005">
      <output id="breathing-scale-y-value">0.5%</output>
    </label>
    <label>上下移動
      <input id="breathing-translate-y" type="range" min="0" max="40" step="0.1" value="0.8">
      <output id="breathing-translate-y-value">0.8px</output>
    </label>
    <div class="button-row" aria-label="呼吸モーション操作">
      <button type="button" id="breathing-emphasize">強調して確認</button>
      <button type="button" id="breathing-reset">デフォルトに戻す</button>
      <button type="button" id="breathing-toggle">呼吸を停止</button>
    </div>
    <p id="breathing-status" class="inline-status" role="status"></p>
    <p class="hint">確認用に広い範囲まで動かせます。周期 0.5〜8秒、縦伸縮 0〜20%、上下移動 0〜40px。実際の既定値は 3.6秒 / 0.5% / 0.8px です。</p>
  `;

  const gazeGroup = controls.querySelector('#gaze-controls');
  if (gazeGroup?.nextSibling) controls.insertBefore(group, gazeGroup.nextSibling);
  else if (gazeGroup) controls.appendChild(group);
  else controls.prepend(group);
  return group;
}

function currentRenderer() {
  return window.blinkDemo?.renderer ?? null;
}

function rendererSupportsBreathing(renderer) {
  return renderer
    && typeof renderer.getBreathingTuning === 'function'
    && typeof renderer.setBreathingTuning === 'function'
    && typeof renderer.startBreathing === 'function'
    && typeof renderer.stopBreathing === 'function'
    && typeof renderer.isBreathing === 'function';
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

ensureBreathingControls();

const periodInput = document.querySelector('#breathing-period-ms');
const scaleInput = document.querySelector('#breathing-scale-y');
const translateInput = document.querySelector('#breathing-translate-y');
const periodOutput = document.querySelector('#breathing-period-value');
const scaleOutput = document.querySelector('#breathing-scale-y-value');
const translateOutput = document.querySelector('#breathing-translate-y-value');
const emphasizeButton = document.querySelector('#breathing-emphasize');
const resetButton = document.querySelector('#breathing-reset');
const toggleButton = document.querySelector('#breathing-toggle');
const statusOutput = document.querySelector('#breathing-status');
const stage = document.querySelector('#stage');
let desiredRunning = true;

function setStatus(message, kind = '') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  if (kind) statusOutput.dataset.kind = kind;
  else delete statusOutput.dataset.kind;
}

function renderOutputs(tuning) {
  const periodMs = finiteNumber(tuning?.periodMs, DEFAULT_BREATHING.periodMs);
  const scaleYAmplitude = finiteNumber(
    tuning?.scaleYAmplitude,
    DEFAULT_BREATHING.scaleYAmplitude,
  );
  const translateYAmplitude = finiteNumber(
    tuning?.translateYAmplitude,
    DEFAULT_BREATHING.translateYAmplitude,
  );

  if (periodOutput) periodOutput.textContent = `${(periodMs / 1000).toFixed(1)}s`;
  if (scaleOutput) scaleOutput.textContent = `${(scaleYAmplitude * 100).toFixed(1)}%`;
  if (translateOutput) translateOutput.textContent = `${translateYAmplitude.toFixed(1)}px`;
}

function syncControls(tuning = currentRenderer()?.getBreathingTuning?.()) {
  if (!tuning) return null;
  if (periodInput && document.activeElement !== periodInput) {
    periodInput.value = String(tuning.periodMs);
  }
  if (scaleInput && document.activeElement !== scaleInput) {
    scaleInput.value = String(tuning.scaleYAmplitude);
  }
  if (translateInput && document.activeElement !== translateInput) {
    translateInput.value = String(tuning.translateYAmplitude);
  }
  renderOutputs(tuning);

  const renderer = currentRenderer();
  const running = rendererSupportsBreathing(renderer) ? renderer.isBreathing() : false;
  if (toggleButton) toggleButton.textContent = running ? '呼吸を停止' : '呼吸を再開';
  setStatus(running ? '呼吸モーション: 実行中' : '呼吸モーション: 停止中');
  return tuning;
}

function readInputs() {
  return {
    periodMs: finiteNumber(periodInput?.value, DEFAULT_BREATHING.periodMs),
    scaleYAmplitude: finiteNumber(scaleInput?.value, DEFAULT_BREATHING.scaleYAmplitude),
    translateYAmplitude: finiteNumber(
      translateInput?.value,
      DEFAULT_BREATHING.translateYAmplitude,
    ),
  };
}

function applyTuning(tuning = readInputs()) {
  const renderer = currentRenderer();
  if (!rendererSupportsBreathing(renderer)) {
    throw new Error('Breathing renderer is not available');
  }
  const applied = renderer.setBreathingTuning(tuning);
  renderOutputs(applied);
  setStatus(renderer.isBreathing() ? '呼吸モーション: 実行中' : '呼吸モーション: 停止中');
  return applied;
}

function setInputs(tuning) {
  if (periodInput) periodInput.value = String(tuning.periodMs);
  if (scaleInput) scaleInput.value = String(tuning.scaleYAmplitude);
  if (translateInput) translateInput.value = String(tuning.translateYAmplitude);
  return applyTuning(tuning);
}

function reapplyDesiredStateAfterRemount() {
  const renderer = currentRenderer();
  if (!rendererSupportsBreathing(renderer)) return false;

  const applied = renderer.setBreathingTuning(readInputs());
  if (desiredRunning) renderer.startBreathing();
  else renderer.stopBreathing();
  syncControls(applied);
  return true;
}

for (const input of [periodInput, scaleInput, translateInput]) {
  input?.addEventListener('input', () => {
    try {
      applyTuning();
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

emphasizeButton?.addEventListener('click', () => {
  try {
    setInputs(EMPHASIZED_BREATHING);
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

resetButton?.addEventListener('click', () => {
  try {
    setInputs(DEFAULT_BREATHING);
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

toggleButton?.addEventListener('click', () => {
  const renderer = currentRenderer();
  if (!rendererSupportsBreathing(renderer)) {
    setStatus('Breathing renderer is not available', 'error');
    return;
  }

  if (renderer.isBreathing()) {
    renderer.stopBreathing();
    desiredRunning = false;
  } else {
    renderer.startBreathing();
    desiredRunning = true;
  }
  syncControls(renderer.getBreathingTuning());
});

const renderer = currentRenderer();
if (rendererSupportsBreathing(renderer)) {
  desiredRunning = renderer.isBreathing();
  syncControls(renderer.getBreathingTuning());
} else {
  setStatus('Breathing renderer is not available', 'error');
  for (const control of [periodInput, scaleInput, translateInput, emphasizeButton, resetButton, toggleButton]) {
    if (control) control.disabled = true;
  }
}

const runtimeObserver = stage && typeof MutationObserver === 'function'
  ? new MutationObserver(() => {
    queueMicrotask(() => {
      try {
        reapplyDesiredStateAfterRemount();
      } catch (error) {
        setStatus(error.message || String(error), 'error');
      }
    });
  })
  : null;

runtimeObserver?.observe(stage, { childList: true });
window.addEventListener('beforeunload', () => runtimeObserver?.disconnect(), { once: true });

window.breathingDemo = Object.freeze({
  applyTuning,
  reset() {
    return setInputs(DEFAULT_BREATHING);
  },
  emphasize() {
    return setInputs(EMPHASIZED_BREATHING);
  },
  sync() {
    return syncControls(currentRenderer()?.getBreathingTuning?.());
  },
});

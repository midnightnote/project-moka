function ensureHeadMotionControls() {
  const existing = document.querySelector('#head-motion-controls');
  if (existing) return existing;

  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'head-motion-controls';
  group.className = 'control-group';
  group.innerHTML = `
    <h3>Head motion tuning</h3>
    <p class="hint">常時idle motionに、speaking=true中だけ発話モーションを加算します。数値変更はその場でpreviewへ反映されます。</p>

    <h4>Idle motion</h4>
    <label>idle有効
      <input id="head-idle-enabled" type="checkbox" checked>
      <output id="head-idle-enabled-value">ON</output>
    </label>
    <label>X 振幅
      <input id="head-idle-x-amplitude" type="range" min="0" max="0.01" step="0.0001">
      <output id="head-idle-x-amplitude-value"></output>
    </label>
    <label>Y 振幅
      <input id="head-idle-y-amplitude" type="range" min="0" max="0.01" step="0.0001">
      <output id="head-idle-y-amplitude-value"></output>
    </label>
    <label>回転振幅
      <input id="head-idle-rotation-amplitude" type="range" min="0" max="3" step="0.05">
      <output id="head-idle-rotation-amplitude-value"></output>
    </label>
    <label>周期倍率
      <input id="head-idle-period-scale" type="range" min="0.25" max="3" step="0.05">
      <output id="head-idle-period-scale-value"></output>
    </label>

    <h4>Speaking additive</h4>
    <label>X 振幅
      <input id="head-speaking-x-amplitude" type="range" min="0" max="0.02" step="0.0001">
      <output id="head-speaking-x-amplitude-value"></output>
    </label>
    <label>Y 振幅
      <input id="head-speaking-y-amplitude" type="range" min="0" max="0.02" step="0.0001">
      <output id="head-speaking-y-amplitude-value"></output>
    </label>
    <label>回転振幅
      <input id="head-speaking-rotation-amplitude" type="range" min="0" max="5" step="0.05">
      <output id="head-speaking-rotation-amplitude-value"></output>
    </label>
    <label>周期倍率
      <input id="head-speaking-period-scale" type="range" min="0.25" max="3" step="0.05">
      <output id="head-speaking-period-scale-value"></output>
    </label>
    <label>attack
      <input id="head-speaking-attack-ms" type="range" min="10" max="3000" step="10">
      <output id="head-speaking-attack-ms-value"></output>
    </label>
    <label>release
      <input id="head-speaking-release-ms" type="range" min="10" max="3000" step="10">
      <output id="head-speaking-release-ms-value"></output>
    </label>

    <div class="button-row" aria-label="head motion操作">
      <button type="button" id="head-motion-reset">デフォルトに戻す</button>
    </div>
    <p id="head-motion-status" class="inline-status" role="status"></p>
    <p class="hint">X/Y振幅はrenderer frame比率です。例: 0.12%なら340px幅で約0.41px。周期倍率を大きくするとゆっくり、小さくすると速くなります。</p>
  `;

  const breathingGroup = controls.querySelector('#breathing-controls');
  if (breathingGroup?.nextSibling) controls.insertBefore(group, breathingGroup.nextSibling);
  else if (breathingGroup) controls.appendChild(group);
  else controls.prepend(group);
  return group;
}

function currentRenderer() {
  return window.blinkDemo?.renderer ?? null;
}

function rendererSupportsHeadMotion(renderer) {
  return renderer
    && typeof renderer.getHeadMotionTuning === 'function'
    && typeof renderer.setHeadMotionTuning === 'function'
    && typeof renderer.resetHeadMotionTuning === 'function';
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

ensureHeadMotionControls();

const idleEnabledInput = document.querySelector('#head-idle-enabled');
const idleXInput = document.querySelector('#head-idle-x-amplitude');
const idleYInput = document.querySelector('#head-idle-y-amplitude');
const idleRotationInput = document.querySelector('#head-idle-rotation-amplitude');
const idlePeriodScaleInput = document.querySelector('#head-idle-period-scale');
const speakingXInput = document.querySelector('#head-speaking-x-amplitude');
const speakingYInput = document.querySelector('#head-speaking-y-amplitude');
const speakingRotationInput = document.querySelector('#head-speaking-rotation-amplitude');
const speakingPeriodScaleInput = document.querySelector('#head-speaking-period-scale');
const speakingAttackInput = document.querySelector('#head-speaking-attack-ms');
const speakingReleaseInput = document.querySelector('#head-speaking-release-ms');
const resetButton = document.querySelector('#head-motion-reset');
const statusOutput = document.querySelector('#head-motion-status');
const stage = document.querySelector('#stage');

const outputs = {
  idleEnabled: document.querySelector('#head-idle-enabled-value'),
  idleXAmplitude: document.querySelector('#head-idle-x-amplitude-value'),
  idleYAmplitude: document.querySelector('#head-idle-y-amplitude-value'),
  idleRotationAmplitude: document.querySelector('#head-idle-rotation-amplitude-value'),
  idlePeriodScale: document.querySelector('#head-idle-period-scale-value'),
  speakingXAmplitude: document.querySelector('#head-speaking-x-amplitude-value'),
  speakingYAmplitude: document.querySelector('#head-speaking-y-amplitude-value'),
  speakingRotationAmplitude: document.querySelector('#head-speaking-rotation-amplitude-value'),
  speakingPeriodScale: document.querySelector('#head-speaking-period-scale-value'),
  speakingAttackMs: document.querySelector('#head-speaking-attack-ms-value'),
  speakingReleaseMs: document.querySelector('#head-speaking-release-ms-value'),
};

let desiredTuning = null;

function setStatus(message, kind = '') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  if (kind) statusOutput.dataset.kind = kind;
  else delete statusOutput.dataset.kind;
}

function renderOutputs(tuning) {
  if (!tuning) return;
  if (outputs.idleEnabled) outputs.idleEnabled.textContent = tuning.idleEnabled ? 'ON' : 'OFF';
  if (outputs.idleXAmplitude) outputs.idleXAmplitude.textContent = `${(tuning.idleXAmplitude * 100).toFixed(2)}%`;
  if (outputs.idleYAmplitude) outputs.idleYAmplitude.textContent = `${(tuning.idleYAmplitude * 100).toFixed(2)}%`;
  if (outputs.idleRotationAmplitude) outputs.idleRotationAmplitude.textContent = `${tuning.idleRotationAmplitude.toFixed(2)}°`;
  if (outputs.idlePeriodScale) outputs.idlePeriodScale.textContent = `${tuning.idlePeriodScale.toFixed(2)}x`;
  if (outputs.speakingXAmplitude) outputs.speakingXAmplitude.textContent = `${(tuning.speakingXAmplitude * 100).toFixed(2)}%`;
  if (outputs.speakingYAmplitude) outputs.speakingYAmplitude.textContent = `${(tuning.speakingYAmplitude * 100).toFixed(2)}%`;
  if (outputs.speakingRotationAmplitude) outputs.speakingRotationAmplitude.textContent = `${tuning.speakingRotationAmplitude.toFixed(2)}°`;
  if (outputs.speakingPeriodScale) outputs.speakingPeriodScale.textContent = `${tuning.speakingPeriodScale.toFixed(2)}x`;
  if (outputs.speakingAttackMs) outputs.speakingAttackMs.textContent = `${tuning.speakingAttackMs.toFixed(0)}ms`;
  if (outputs.speakingReleaseMs) outputs.speakingReleaseMs.textContent = `${tuning.speakingReleaseMs.toFixed(0)}ms`;
}

function writeInputs(tuning) {
  if (!tuning) return;
  if (idleEnabledInput) idleEnabledInput.checked = Boolean(tuning.idleEnabled);
  if (idleXInput) idleXInput.value = String(tuning.idleXAmplitude);
  if (idleYInput) idleYInput.value = String(tuning.idleYAmplitude);
  if (idleRotationInput) idleRotationInput.value = String(tuning.idleRotationAmplitude);
  if (idlePeriodScaleInput) idlePeriodScaleInput.value = String(tuning.idlePeriodScale);
  if (speakingXInput) speakingXInput.value = String(tuning.speakingXAmplitude);
  if (speakingYInput) speakingYInput.value = String(tuning.speakingYAmplitude);
  if (speakingRotationInput) speakingRotationInput.value = String(tuning.speakingRotationAmplitude);
  if (speakingPeriodScaleInput) speakingPeriodScaleInput.value = String(tuning.speakingPeriodScale);
  if (speakingAttackInput) speakingAttackInput.value = String(tuning.speakingAttackMs);
  if (speakingReleaseInput) speakingReleaseInput.value = String(tuning.speakingReleaseMs);
  renderOutputs(tuning);
}

function readInputs(fallback = desiredTuning ?? {}) {
  return {
    idleEnabled: Boolean(idleEnabledInput?.checked),
    idleXAmplitude: finiteNumber(idleXInput?.value, fallback.idleXAmplitude ?? 0),
    idleYAmplitude: finiteNumber(idleYInput?.value, fallback.idleYAmplitude ?? 0),
    idleRotationAmplitude: finiteNumber(
      idleRotationInput?.value,
      fallback.idleRotationAmplitude ?? 0,
    ),
    idlePeriodScale: finiteNumber(idlePeriodScaleInput?.value, fallback.idlePeriodScale ?? 1),
    speakingXAmplitude: finiteNumber(
      speakingXInput?.value,
      fallback.speakingXAmplitude ?? 0,
    ),
    speakingYAmplitude: finiteNumber(
      speakingYInput?.value,
      fallback.speakingYAmplitude ?? 0,
    ),
    speakingRotationAmplitude: finiteNumber(
      speakingRotationInput?.value,
      fallback.speakingRotationAmplitude ?? 0,
    ),
    speakingPeriodScale: finiteNumber(
      speakingPeriodScaleInput?.value,
      fallback.speakingPeriodScale ?? 1,
    ),
    speakingAttackMs: finiteNumber(
      speakingAttackInput?.value,
      fallback.speakingAttackMs ?? 420,
    ),
    speakingReleaseMs: finiteNumber(
      speakingReleaseInput?.value,
      fallback.speakingReleaseMs ?? 520,
    ),
  };
}

function syncControls(tuning = currentRenderer()?.getHeadMotionTuning?.()) {
  if (!tuning) return null;
  desiredTuning = { ...tuning };
  writeInputs(tuning);
  setStatus(tuning.idleEnabled
    ? '常時idle motion: ON / speaking時は追加モーションを加算'
    : '常時idle motion: OFF / speaking時のみ追加モーション');
  return tuning;
}

function applyTuning(tuning = readInputs()) {
  const renderer = currentRenderer();
  if (!rendererSupportsHeadMotion(renderer)) {
    throw new Error('Head motion renderer is not available');
  }
  const applied = renderer.setHeadMotionTuning(tuning);
  desiredTuning = { ...applied };
  writeInputs(applied);
  setStatus(applied.idleEnabled
    ? '常時idle motion: ON / speaking時は追加モーションを加算'
    : '常時idle motion: OFF / speaking時のみ追加モーション');
  return applied;
}

function reapplyDesiredTuningAfterRemount() {
  const renderer = currentRenderer();
  if (!rendererSupportsHeadMotion(renderer) || !desiredTuning) return false;
  const applied = renderer.setHeadMotionTuning(desiredTuning);
  desiredTuning = { ...applied };
  writeInputs(applied);
  setStatus('Editor JSON再読込後もhead motion設定を維持しました。');
  return true;
}

for (const input of [
  idleXInput,
  idleYInput,
  idleRotationInput,
  idlePeriodScaleInput,
  speakingXInput,
  speakingYInput,
  speakingRotationInput,
  speakingPeriodScaleInput,
  speakingAttackInput,
  speakingReleaseInput,
]) {
  input?.addEventListener('input', () => {
    try {
      applyTuning();
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

idleEnabledInput?.addEventListener('change', () => {
  try {
    applyTuning();
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

resetButton?.addEventListener('click', () => {
  const renderer = currentRenderer();
  if (!rendererSupportsHeadMotion(renderer)) {
    setStatus('Head motion renderer is not available', 'error');
    return;
  }
  try {
    const applied = renderer.resetHeadMotionTuning();
    desiredTuning = { ...applied };
    writeInputs(applied);
    setStatus('head motionをデフォルトに戻しました。');
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

const renderer = currentRenderer();
if (rendererSupportsHeadMotion(renderer)) {
  syncControls(renderer.getHeadMotionTuning());
} else {
  setStatus('Head motion renderer is not available', 'error');
  for (const control of [
    idleEnabledInput,
    idleXInput,
    idleYInput,
    idleRotationInput,
    idlePeriodScaleInput,
    speakingXInput,
    speakingYInput,
    speakingRotationInput,
    speakingPeriodScaleInput,
    speakingAttackInput,
    speakingReleaseInput,
    resetButton,
  ]) {
    if (control) control.disabled = true;
  }
}

const runtimeObserver = stage && typeof MutationObserver === 'function'
  ? new MutationObserver(() => {
    queueMicrotask(() => {
      try {
        reapplyDesiredTuningAfterRemount();
      } catch (error) {
        setStatus(error.message || String(error), 'error');
      }
    });
  })
  : null;

runtimeObserver?.observe(stage, { childList: true });
window.addEventListener('beforeunload', () => runtimeObserver?.disconnect(), { once: true });

window.headMotionDemo = Object.freeze({
  applyTuning,
  reset() {
    const current = currentRenderer();
    if (!rendererSupportsHeadMotion(current)) throw new Error('Head motion renderer is not available');
    const applied = current.resetHeadMotionTuning();
    desiredTuning = { ...applied };
    writeInputs(applied);
    return applied;
  },
  sync() {
    return syncControls(currentRenderer()?.getHeadMotionTuning?.());
  },
});
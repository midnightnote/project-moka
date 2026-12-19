const GROUPS = Object.freeze({
  nameTag: Object.freeze({ label: '名札', amplitudeMax: 2 }),
  ear: Object.freeze({ label: '耳', amplitudeMax: 2 }),
  hair: Object.freeze({ label: '髪・頭アクセサリー', amplitudeMax: 2 }),
  tail: Object.freeze({ label: 'しっぽ', amplitudeMax: 2.5 }),
});

function ensureControls() {
  const existing = document.querySelector('#secondary-motion-controls');
  if (existing) return existing;
  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'secondary-motion-controls';
  group.className = 'control-group';
  const groupMarkup = Object.entries(GROUPS).map(([key, config]) => `
    <h4>${config.label}</h4>
    <label>揺れ幅
      <input data-secondary-group="${key}" data-secondary-key="amplitude" type="range" min="0" max="${config.amplitudeMax}" step="0.05">
      <output data-secondary-output="${key}.amplitude"></output>
    </label>
    <label>減衰
      <input data-secondary-group="${key}" data-secondary-key="damping" type="range" min="0" max="1" step="0.05">
      <output data-secondary-output="${key}.damping"></output>
    </label>
    <label>遅延
      <input data-secondary-group="${key}" data-secondary-key="delayMs" type="range" min="20" max="600" step="10">
      <output data-secondary-output="${key}.delayMs"></output>
    </label>
  `).join('');

  group.innerHTML = `
    <h3>Secondary motion tuning</h3>
    <p class="hint">頭・体の動きへ少し遅れて追従する二次モーションです。値はpreviewへ即時反映されます。</p>
    <label>二次モーション有効
      <input id="secondary-motion-enabled" type="checkbox" checked>
      <output id="secondary-motion-enabled-value">ON</output>
    </label>
    ${groupMarkup}
    <h4>しっぽ idle</h4>
    <label>idle回転振幅
      <input data-secondary-group="tail" data-secondary-key="idleRotationAmplitude" type="range" min="0" max="4" step="0.1">
      <output data-secondary-output="tail.idleRotationAmplitude"></output>
    </label>
    <label>idle周期
      <input data-secondary-group="tail" data-secondary-key="idlePeriodMs" type="range" min="500" max="8000" step="100">
      <output data-secondary-output="tail.idlePeriodMs"></output>
    </label>
    <h4>髪 idle</h4>
    <label>idle回転振幅
      <input id="hair-idle-rotation-amplitude" type="range" min="0" max="6" step="0.1">
      <output id="hair-idle-rotation-amplitude-output"></output>
    </label>
    <label>idle周期
      <input id="hair-idle-period-ms" type="range" min="500" max="8000" step="100">
      <output id="hair-idle-period-ms-output"></output>
    </label>
    <div class="button-row" aria-label="secondary motion操作">
      <button type="button" id="secondary-motion-reset">デフォルトに戻す</button>
    </div>
    <p id="secondary-motion-status" class="inline-status" role="status"></p>
    <p class="hint">揺れ幅は親動作に対する追従差の倍率、減衰は停止後の収束の強さ、遅延は追従の遅さです。OFF時は追加transformを除去します。髪idleは前髪/後ろ髪のみに加わり、発話中は停止します。</p>
  `;

  const headMotionGroup = controls.querySelector('#head-motion-controls');
  if (headMotionGroup?.nextSibling) controls.insertBefore(group, headMotionGroup.nextSibling);
  else if (headMotionGroup) controls.appendChild(group);
  else controls.prepend(group);
  return group;
}

function renderer() {
  return window.blinkDemo?.renderer ?? null;
}

function supportsSecondaryMotion(value) {
  return value
    && typeof value.getSecondaryMotionTuning === 'function'
    && typeof value.setSecondaryMotionTuning === 'function'
    && typeof value.resetSecondaryMotionTuning === 'function';
}

function supportsHairIdle(value) {
  return value
    && typeof value.getHairIdleTuning === 'function'
    && typeof value.setHairIdleTuning === 'function'
    && typeof value.resetHairIdleTuning === 'function';
}

function finite(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

ensureControls();

const enabledInput = document.querySelector('#secondary-motion-enabled');
const enabledOutput = document.querySelector('#secondary-motion-enabled-value');
const resetButton = document.querySelector('#secondary-motion-reset');
const statusOutput = document.querySelector('#secondary-motion-status');
const stage = document.querySelector('#stage');
const hairIdleAmplitudeInput = document.querySelector('#hair-idle-rotation-amplitude');
const hairIdleAmplitudeOutput = document.querySelector('#hair-idle-rotation-amplitude-output');
const hairIdlePeriodInput = document.querySelector('#hair-idle-period-ms');
const hairIdlePeriodOutput = document.querySelector('#hair-idle-period-ms-output');
let desiredTuning = null;
let desiredHairIdleTuning = null;

function setStatus(message, kind = '') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  if (kind) statusOutput.dataset.kind = kind;
  else delete statusOutput.dataset.kind;
}

function formatValue(key, value) {
  if (key === 'delayMs' || key === 'idlePeriodMs') return `${Math.round(value)}ms`;
  if (key === 'idleRotationAmplitude') return `${Number(value).toFixed(1)}°`;
  return Number(value).toFixed(2);
}

function writeControls(tuning) {
  if (!tuning) return;
  if (enabledInput) enabledInput.checked = Boolean(tuning.enabled);
  if (enabledOutput) enabledOutput.textContent = tuning.enabled ? 'ON' : 'OFF';
  for (const input of document.querySelectorAll('[data-secondary-group][data-secondary-key]')) {
    const group = input.dataset.secondaryGroup;
    const key = input.dataset.secondaryKey;
    const value = tuning.groups?.[group]?.[key];
    if (!Number.isFinite(value)) continue;
    input.value = String(value);
    const output = document.querySelector(`[data-secondary-output="${group}.${key}"]`);
    if (output) output.textContent = formatValue(key, value);
  }
}

function readControls(fallback = desiredTuning) {
  const groups = {};
  for (const [group] of Object.entries(GROUPS)) {
    groups[group] = { ...(fallback?.groups?.[group] ?? {}) };
  }
  for (const input of document.querySelectorAll('[data-secondary-group][data-secondary-key]')) {
    const group = input.dataset.secondaryGroup;
    const key = input.dataset.secondaryKey;
    groups[group][key] = finite(input.value, groups[group][key] ?? 0);
  }
  return { enabled: Boolean(enabledInput?.checked), groups };
}

function syncControls(tuning = renderer()?.getSecondaryMotionTuning?.()) {
  if (!tuning) return null;
  desiredTuning = {
    enabled: tuning.enabled,
    groups: Object.fromEntries(
      Object.entries(tuning.groups).map(([name, value]) => [name, { ...value }]),
    ),
  };
  writeControls(tuning);
  setStatus(tuning.enabled ? '二次モーション: ON' : '二次モーション: OFF');
  return tuning;
}

function applyTuning(tuning = readControls()) {
  const current = renderer();
  if (!supportsSecondaryMotion(current)) throw new Error('Secondary motion renderer is not available');
  const applied = current.setSecondaryMotionTuning(tuning);
  syncControls(applied);
  return applied;
}

function writeHairIdleControls(tuning) {
  if (!tuning) return;
  if (hairIdleAmplitudeInput) hairIdleAmplitudeInput.value = String(tuning.rotationAmplitude);
  if (hairIdleAmplitudeOutput) hairIdleAmplitudeOutput.textContent = `${Number(tuning.rotationAmplitude).toFixed(1)}°`;
  if (hairIdlePeriodInput) hairIdlePeriodInput.value = String(tuning.periodMs);
  if (hairIdlePeriodOutput) hairIdlePeriodOutput.textContent = `${Math.round(tuning.periodMs)}ms`;
}

function syncHairIdleControls(tuning = renderer()?.getHairIdleTuning?.()) {
  if (!tuning) return null;
  desiredHairIdleTuning = { ...tuning };
  writeHairIdleControls(tuning);
  return tuning;
}

function readHairIdleControls() {
  return {
    rotationAmplitude: finite(hairIdleAmplitudeInput?.value, desiredHairIdleTuning?.rotationAmplitude ?? 0),
    periodMs: finite(hairIdlePeriodInput?.value, desiredHairIdleTuning?.periodMs ?? 0),
  };
}

function applyHairIdleTuning(tuning = readHairIdleControls()) {
  const current = renderer();
  if (!supportsHairIdle(current)) throw new Error('Hair idle tuning is not available');
  const applied = current.setHairIdleTuning(tuning);
  syncHairIdleControls(applied);
  return applied;
}

for (const input of document.querySelectorAll('[data-secondary-group][data-secondary-key]')) {
  input.addEventListener('input', () => {
    try {
      applyTuning();
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

enabledInput?.addEventListener('change', () => {
  try {
    applyTuning();
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

for (const input of [hairIdleAmplitudeInput, hairIdlePeriodInput]) {
  input?.addEventListener('input', () => {
    try {
      applyHairIdleTuning();
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

resetButton?.addEventListener('click', () => {
  const current = renderer();
  if (!supportsSecondaryMotion(current)) {
    setStatus('Secondary motion renderer is not available', 'error');
    return;
  }
  try {
    syncControls(current.resetSecondaryMotionTuning());
    if (supportsHairIdle(current)) syncHairIdleControls(current.resetHairIdleTuning());
    setStatus('二次モーションをデフォルトに戻しました。');
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

function reapplyAfterRemount() {
  const current = renderer();
  let reapplied = false;
  if (supportsSecondaryMotion(current) && desiredTuning) {
    syncControls(current.setSecondaryMotionTuning(desiredTuning));
    reapplied = true;
  }
  if (supportsHairIdle(current) && desiredHairIdleTuning) {
    syncHairIdleControls(current.setHairIdleTuning(desiredHairIdleTuning));
    reapplied = true;
  }
  if (reapplied) setStatus('Editor JSON再読込後もsecondary motion設定を維持しました。');
  return reapplied;
}

const current = renderer();
if (supportsSecondaryMotion(current)) {
  syncControls(current.getSecondaryMotionTuning());
} else {
  setStatus('Secondary motion renderer is not available', 'error');
}
if (supportsHairIdle(current)) syncHairIdleControls(current.getHairIdleTuning());

const runtimeObserver = stage && typeof MutationObserver === 'function'
  ? new MutationObserver(() => queueMicrotask(() => {
    try {
      reapplyAfterRemount();
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  }))
  : null;

runtimeObserver?.observe(stage, { childList: true });
window.addEventListener('beforeunload', () => runtimeObserver?.disconnect(), { once: true });

window.secondaryMotionDemo = Object.freeze({
  applyTuning,
  syncControls,
  applyHairIdleTuning,
  syncHairIdleControls,
  reset() {
    const currentRenderer = renderer();
    if (!supportsSecondaryMotion(currentRenderer)) return null;
    return syncControls(currentRenderer.resetSecondaryMotionTuning());
  },
});

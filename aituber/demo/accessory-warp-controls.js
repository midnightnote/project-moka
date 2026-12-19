const ACCESSORY_PROFILES = Object.freeze({
  flowerAngleMultipliers: '花（頭の付け根 → 先端）',
  lanyardAngleMultipliers: '名札ストラップ（首元 → 先端）',
});

function ensureControls() {
  const existing = document.querySelector('#accessory-warp-controls');
  if (existing) return existing;
  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'accessory-warp-controls';
  group.className = 'control-group';
  group.innerHTML = `
    <h3>Accessory segment warp</h3>
    <p class="hint">花と名札ストラップをroot-to-tip方向へ分割し、付け根を小さく、先端ほど大きく揺らします。flower / 名札には独立idleを追加しません。</p>
    <label>分割点数
      <select id="accessory-warp-point-count">
        <option value="5">5点</option>
        <option value="6">6点</option>
        <option value="7">7点</option>
        <option value="8">8点</option>
        <option value="9">9点</option>
      </select>
    </label>
    <label>segment overlap
      <input id="accessory-warp-overlap-px" type="range" min="0" max="5" step="0.25">
      <output id="accessory-warp-overlap-output"></output>
    </label>
    <h4>花</h4>
    <div id="accessory-warp-flower-profile"></div>
    <h4>名札ストラップ</h4>
    <div id="accessory-warp-lanyard-profile"></div>
    <h4>名札本体</h4>
    <label>先端追従倍率
      <input id="accessory-warp-name-tag-terminal" type="range" min="0" max="3" step="0.05">
      <output id="accessory-warp-name-tag-terminal-output"></output>
    </label>
    <h4>花の横移動慣性</h4>
    <label>横移動→曲げ強度
      <input id="accessory-warp-flower-translation-bend-gain" type="range" min="0" max="4" step="0.05">
      <output id="accessory-warp-flower-translation-bend-gain-output"></output>
    </label>
    <div class="button-row" aria-label="accessory warp操作">
      <button type="button" id="accessory-warp-reset">デフォルトに戻す</button>
    </div>
    <p id="accessory-warp-status" class="inline-status" role="status"></p>
    <p class="hint">各segment倍率はroot側からtip側の順です。調整範囲は-3×〜5×です。0×は付け根を固定寄り、1×は元のsecondary motion相当、1×超は先端側を強く振ります。名札本体はストラップ先端に付く剛体として追従します。横移動→曲げ強度は「分身の術」などの横移動時、頭のsecondary motion追従差を花のsegment bendへ加算する強さです。0にすると従来のrotation-onlyへ戻ります。</p>
  `;

  const hairWarpGroup = controls.querySelector('#hair-warp-controls');
  if (hairWarpGroup?.nextSibling) controls.insertBefore(group, hairWarpGroup.nextSibling);
  else if (hairWarpGroup) controls.appendChild(group);
  else controls.appendChild(group);
  return group;
}

function renderer() {
  return window.blinkDemo?.renderer ?? null;
}

function supportsAccessoryWarp(value) {
  return value
    && typeof value.getAccessoryWarpTuning === 'function'
    && typeof value.setAccessoryWarpTuning === 'function'
    && typeof value.resetAccessoryWarpTuning === 'function';
}

function currentAccessoryWarpRenderer() {
  const current = renderer();
  return supportsAccessoryWarp(current) ? current : null;
}

const stage = document.querySelector('#stage');
const group = ensureControls();
const pointCountSelect = group.querySelector('#accessory-warp-point-count');
const overlapInput = group.querySelector('#accessory-warp-overlap-px');
const overlapOutput = group.querySelector('#accessory-warp-overlap-output');
const flowerContainer = group.querySelector('#accessory-warp-flower-profile');
const lanyardContainer = group.querySelector('#accessory-warp-lanyard-profile');
const terminalInput = group.querySelector('#accessory-warp-name-tag-terminal');
const terminalOutput = group.querySelector('#accessory-warp-name-tag-terminal-output');
const translationBendGainInput = group.querySelector('#accessory-warp-flower-translation-bend-gain');
const translationBendGainOutput = group.querySelector('#accessory-warp-flower-translation-bend-gain-output');
const resetButton = group.querySelector('#accessory-warp-reset');
const statusOutput = group.querySelector('#accessory-warp-status');
const modelJsonApplyButton = document.querySelector('#model-json-apply');
let desiredTuning = null;
let lastRenderer = null;

function setStatus(message, kind = '') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  if (kind) statusOutput.dataset.kind = kind;
  else delete statusOutput.dataset.kind;
}

function formatMultiplier(value) {
  return `${Number(value).toFixed(2)}×`;
}

function snapshotTuning(tuning) {
  return {
    pointCount: tuning.pointCount,
    overlapPx: tuning.overlapPx,
    flowerAngleMultipliers: [...tuning.flowerAngleMultipliers],
    lanyardAngleMultipliers: [...tuning.lanyardAngleMultipliers],
    nameTagTerminalMultiplier: tuning.nameTagTerminalMultiplier,
    flowerTranslationBendGain: tuning.flowerTranslationBendGain,
  };
}

function createMultiplierControl(profileKey, index, value) {
  const label = document.createElement('label');
  const name = document.createElement('span');
  const input = document.createElement('input');
  const output = document.createElement('output');

  name.textContent = `root→tip ${index + 1}`;
  input.type = 'range';
  input.min = '-3';
  input.max = '5';
  input.step = '0.05';
  input.value = String(value);
  input.dataset.accessoryWarpProfile = profileKey;
  input.dataset.accessoryWarpSegment = String(index);
  output.textContent = formatMultiplier(value);

  input.addEventListener('input', () => {
    const current = currentAccessoryWarpRenderer();
    if (!current) return;
    try {
      const tuning = current.getAccessoryWarpTuning();
      const nextValues = [...tuning[profileKey]];
      nextValues[index] = Number(input.value);
      const applied = current.setAccessoryWarpTuning({ [profileKey]: nextValues });
      desiredTuning = snapshotTuning(applied);
      output.textContent = formatMultiplier(input.value);
      setStatus(`${ACCESSORY_PROFILES[profileKey]} ${index + 1}: ${formatMultiplier(input.value)}`);
    } catch (error) {
      setStatus(`角度倍率の反映に失敗: ${error.message}`, 'error');
    }
  });

  label.appendChild(name);
  label.appendChild(input);
  label.appendChild(output);
  return label;
}

function renderProfile(container, profileKey, values) {
  if (!container) return;
  container.replaceChildren(...values.map((value, index) => (
    createMultiplierControl(profileKey, index, value)
  )));
}

function syncControls(tuning = currentAccessoryWarpRenderer()?.getAccessoryWarpTuning?.()) {
  if (!tuning) return null;
  desiredTuning = snapshotTuning(tuning);
  if (pointCountSelect) pointCountSelect.value = String(tuning.pointCount);
  if (overlapInput) overlapInput.value = String(tuning.overlapPx);
  if (overlapOutput) overlapOutput.textContent = `${Number(tuning.overlapPx).toFixed(2)}px`;
  if (terminalInput) terminalInput.value = String(tuning.nameTagTerminalMultiplier);
  if (terminalOutput) terminalOutput.textContent = formatMultiplier(tuning.nameTagTerminalMultiplier);
  if (translationBendGainInput) translationBendGainInput.value = String(tuning.flowerTranslationBendGain);
  if (translationBendGainOutput) translationBendGainOutput.textContent = formatMultiplier(tuning.flowerTranslationBendGain);
  renderProfile(flowerContainer, 'flowerAngleMultipliers', tuning.flowerAngleMultipliers);
  renderProfile(lanyardContainer, 'lanyardAngleMultipliers', tuning.lanyardAngleMultipliers);
  setStatus(`${tuning.pointCount}点 / ${tuning.pointCount - 1}segment / overlap ${Number(tuning.overlapPx).toFixed(2)}px / 名札 ${formatMultiplier(tuning.nameTagTerminalMultiplier)} / 横移動bend ${formatMultiplier(tuning.flowerTranslationBendGain)}`);
  return tuning;
}

pointCountSelect?.addEventListener('change', () => {
  const current = currentAccessoryWarpRenderer();
  if (!current) return;
  try {
    syncControls(current.setAccessoryWarpTuning({ pointCount: Number(pointCountSelect.value) }));
  } catch (error) {
    setStatus(`分割点数の反映に失敗: ${error.message}`, 'error');
  }
});

overlapInput?.addEventListener('input', () => {
  const current = currentAccessoryWarpRenderer();
  if (!current) return;
  try {
    const tuning = current.setAccessoryWarpTuning({ overlapPx: Number(overlapInput.value) });
    desiredTuning = snapshotTuning(tuning);
    if (overlapOutput) overlapOutput.textContent = `${Number(tuning.overlapPx).toFixed(2)}px`;
    setStatus(`overlap: ${Number(tuning.overlapPx).toFixed(2)}px`);
  } catch (error) {
    setStatus(`overlapの反映に失敗: ${error.message}`, 'error');
  }
});

terminalInput?.addEventListener('input', () => {
  const current = currentAccessoryWarpRenderer();
  if (!current) return;
  try {
    const tuning = current.setAccessoryWarpTuning({
      nameTagTerminalMultiplier: Number(terminalInput.value),
    });
    desiredTuning = snapshotTuning(tuning);
    if (terminalOutput) terminalOutput.textContent = formatMultiplier(tuning.nameTagTerminalMultiplier);
    setStatus(`名札本体の先端追従倍率: ${formatMultiplier(tuning.nameTagTerminalMultiplier)}`);
  } catch (error) {
    setStatus(`名札倍率の反映に失敗: ${error.message}`, 'error');
  }
});

translationBendGainInput?.addEventListener('input', () => {
  const current = currentAccessoryWarpRenderer();
  if (!current) return;
  try {
    const tuning = current.setAccessoryWarpTuning({
      flowerTranslationBendGain: Number(translationBendGainInput.value),
    });
    desiredTuning = snapshotTuning(tuning);
    if (translationBendGainOutput) translationBendGainOutput.textContent = formatMultiplier(tuning.flowerTranslationBendGain);
    setStatus(`花の横移動→曲げ強度: ${formatMultiplier(tuning.flowerTranslationBendGain)}`);
  } catch (error) {
    setStatus(`横移動→曲げ強度の反映に失敗: ${error.message}`, 'error');
  }
});

resetButton?.addEventListener('click', () => {
  const current = currentAccessoryWarpRenderer();
  if (!current) return;
  try {
    syncControls(current.resetAccessoryWarpTuning());
    setStatus('Accessory segment warpをデフォルトに戻しました。');
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

function reapplyDesiredTuningAfterRemount() {
  const current = currentAccessoryWarpRenderer();
  if (!current || current === lastRenderer) return false;
  lastRenderer = current;
  if (!desiredTuning) {
    syncControls(current.getAccessoryWarpTuning());
    return true;
  }
  try {
    syncControls(current.setAccessoryWarpTuning(desiredTuning));
    setStatus('Editor JSON再読込後もaccessory warp設定を維持しました。');
  } catch (error) {
    setStatus(`JSON再読込後のaccessory warp再適用に失敗: ${error.message}`, 'error');
  }
  return true;
}

modelJsonApplyButton?.addEventListener('click', () => {
  const snapshot = desiredTuning ?? currentAccessoryWarpRenderer()?.getAccessoryWarpTuning?.();
  if (!snapshot) return;
  window.setTimeout(() => {
    const current = currentAccessoryWarpRenderer();
    if (!current) return;
    try {
      syncControls(current.setAccessoryWarpTuning(snapshot));
      setStatus('Editor JSON再読込後もaccessory warp設定を維持しました。');
    } catch (error) {
      setStatus(`JSON再読込後のaccessory warp再適用に失敗: ${error.message}`, 'error');
    }
  }, 0);
}, { capture: true });

const current = currentAccessoryWarpRenderer();
if (current) {
  lastRenderer = current;
  syncControls(current.getAccessoryWarpTuning());
} else {
  setStatus('Accessory warp renderer is not available', 'error');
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

window.accessoryWarpDemo = Object.freeze({
  get renderer() { return currentAccessoryWarpRenderer(); },
  syncControls,
});

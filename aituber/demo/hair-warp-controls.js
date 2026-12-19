const HAIR_PROFILES = Object.freeze({
  frontAngleMultipliers: '前髪',
  backAngleMultipliers: '後ろ髪',
});

function ensureControls() {
  const existing = document.querySelector('#hair-warp-controls');
  if (existing) return existing;
  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'hair-warp-controls';
  group.className = 'control-group';
  group.innerHTML = `
    <h3>Hair segment warp</h3>
    <p class="hint">上まぶたのsegment warpと同じ方式で、髪PNGを縦方向へ分割し、根元から毛先へ角度を変えます。</p>
    <label>分割点数
      <select id="hair-warp-point-count">
        <option value="5">5点</option>
        <option value="6">6点</option>
        <option value="7">7点</option>
        <option value="8">8点</option>
        <option value="9">9点</option>
      </select>
    </label>
    <label>segment overlap
      <input id="hair-warp-overlap-px" type="range" min="0" max="5" step="0.25">
      <output id="hair-warp-overlap-output"></output>
    </label>
    <h4>前髪</h4>
    <div id="hair-warp-front-profile"></div>
    <h4>後ろ髪</h4>
    <div id="hair-warp-back-profile"></div>
    <div class="button-row" aria-label="hair warp操作">
      <button type="button" id="hair-warp-reset">デフォルトに戻す</button>
    </div>
    <p id="hair-warp-status" class="inline-status" role="status"></p>
    <p class="hint">各segmentの実角度は「髪のsecondary motion回転 × 角度倍率」。0×は根元をほぼ固定、1×は従来回転、1×超は毛先側を強く振ります。</p>
  `;

  const secondaryGroup = controls.querySelector('#secondary-motion-controls');
  if (secondaryGroup?.nextSibling) controls.insertBefore(group, secondaryGroup.nextSibling);
  else if (secondaryGroup) controls.appendChild(group);
  else controls.appendChild(group);
  return group;
}

function renderer() {
  return window.blinkDemo?.renderer ?? null;
}

function supportsHairWarp(value) {
  return value
    && typeof value.getHairWarpTuning === 'function'
    && typeof value.setHairWarpTuning === 'function'
    && typeof value.resetHairWarpTuning === 'function';
}

function currentHairWarpRenderer() {
  const current = renderer();
  return supportsHairWarp(current) ? current : null;
}

const group = ensureControls();
const pointCountSelect = group.querySelector('#hair-warp-point-count');
const overlapInput = group.querySelector('#hair-warp-overlap-px');
const overlapOutput = group.querySelector('#hair-warp-overlap-output');
const frontContainer = group.querySelector('#hair-warp-front-profile');
const backContainer = group.querySelector('#hair-warp-back-profile');
const resetButton = group.querySelector('#hair-warp-reset');
const statusOutput = group.querySelector('#hair-warp-status');
const modelJsonApplyButton = document.querySelector('#model-json-apply');
let desiredTuning = null;

function setStatus(message, kind = '') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  if (kind) statusOutput.dataset.kind = kind;
  else delete statusOutput.dataset.kind;
}

function formatMultiplier(value) {
  return `${Number(value).toFixed(2)}×`;
}

function createMultiplierControl(profileKey, index, value) {
  const label = document.createElement('label');
  const name = document.createElement('span');
  const input = document.createElement('input');
  const output = document.createElement('output');

  name.textContent = `segment ${index + 1}`;
  input.type = 'range';
  input.min = '-1.5';
  input.max = '2.5';
  input.step = '0.05';
  input.value = String(value);
  input.dataset.hairWarpProfile = profileKey;
  input.dataset.hairWarpSegment = String(index);
  output.textContent = formatMultiplier(value);

  input.addEventListener('input', () => {
    const current = currentHairWarpRenderer();
    if (!current) return;
    try {
      const tuning = current.getHairWarpTuning();
      const nextValues = [...tuning[profileKey]];
      nextValues[index] = Number(input.value);
      const applied = current.setHairWarpTuning({ [profileKey]: nextValues });
      desiredTuning = snapshotTuning(applied);
      output.textContent = formatMultiplier(input.value);
      setStatus(`${HAIR_PROFILES[profileKey]} segment ${index + 1}: ${formatMultiplier(input.value)}`);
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

function snapshotTuning(tuning) {
  return {
    pointCount: tuning.pointCount,
    overlapPx: tuning.overlapPx,
    frontAngleMultipliers: [...tuning.frontAngleMultipliers],
    backAngleMultipliers: [...tuning.backAngleMultipliers],
  };
}

function syncControls(tuning = currentHairWarpRenderer()?.getHairWarpTuning?.()) {
  if (!tuning) return null;
  desiredTuning = snapshotTuning(tuning);
  if (pointCountSelect) pointCountSelect.value = String(tuning.pointCount);
  if (overlapInput) overlapInput.value = String(tuning.overlapPx);
  if (overlapOutput) overlapOutput.textContent = `${Number(tuning.overlapPx).toFixed(2)}px`;
  renderProfile(frontContainer, 'frontAngleMultipliers', tuning.frontAngleMultipliers);
  renderProfile(backContainer, 'backAngleMultipliers', tuning.backAngleMultipliers);
  setStatus(`${tuning.pointCount}点 / ${tuning.pointCount - 1}segment / overlap ${Number(tuning.overlapPx).toFixed(2)}px`);
  return tuning;
}

pointCountSelect?.addEventListener('change', () => {
  const current = currentHairWarpRenderer();
  if (!current) return;
  try {
    syncControls(current.setHairWarpTuning({ pointCount: Number(pointCountSelect.value) }));
  } catch (error) {
    setStatus(`分割点数の反映に失敗: ${error.message}`, 'error');
  }
});

overlapInput?.addEventListener('input', () => {
  const current = currentHairWarpRenderer();
  if (!current) return;
  try {
    const tuning = current.setHairWarpTuning({ overlapPx: Number(overlapInput.value) });
    desiredTuning = snapshotTuning(tuning);
    if (overlapOutput) overlapOutput.textContent = `${Number(tuning.overlapPx).toFixed(2)}px`;
    setStatus(`overlap: ${Number(tuning.overlapPx).toFixed(2)}px`);
  } catch (error) {
    setStatus(`overlapの反映に失敗: ${error.message}`, 'error');
  }
});

resetButton?.addEventListener('click', () => {
  const current = currentHairWarpRenderer();
  if (!current) return;
  try {
    syncControls(current.resetHairWarpTuning());
    setStatus('Hair segment warpをデフォルトに戻しました。');
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  }
});

modelJsonApplyButton?.addEventListener('click', () => {
  const snapshot = desiredTuning ?? currentHairWarpRenderer()?.getHairWarpTuning?.();
  if (!snapshot) return;
  window.setTimeout(() => {
    const current = currentHairWarpRenderer();
    if (!current) return;
    try {
      syncControls(current.setHairWarpTuning(snapshot));
      setStatus('Editor JSON再読込後もhair warp設定を維持しました。');
    } catch (error) {
      setStatus(`JSON再読込後のhair warp再適用に失敗: ${error.message}`, 'error');
    }
  }, 0);
}, { capture: true });

const current = currentHairWarpRenderer();
if (current) {
  syncControls(current.getHairWarpTuning());
} else {
  setStatus('Hair warp renderer is not available', 'error');
}

window.hairWarpDemo = Object.freeze({
  get renderer() { return currentHairWarpRenderer(); },
  syncControls,
});

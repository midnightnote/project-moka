const pointCountSelect = document.querySelector('#lid-warp-point-count');
const overlapInput = document.querySelector('#lid-warp-overlap-px');
const overlapOutput = document.querySelector('#lid-warp-overlap-output');
const closedScaleYInput = document.querySelector('#lid-warp-closed-scale-y');
const closedScaleYOutput = document.querySelector('#lid-warp-closed-scale-y-output');
const leftAnglesContainer = document.querySelector('#lid-warp-left-angles');
const rightAnglesContainer = document.querySelector('#lid-warp-right-angles');
const resetButton = document.querySelector('#lid-warp-reset');
const statusOutput = document.querySelector('#lid-warp-status');
const modelJsonApplyButton = document.querySelector('#model-json-apply');

function currentRenderer() {
  return window.blinkDemo?.renderer ?? null;
}

function hasBlinkWarpApi(renderer) {
  return Boolean(
    renderer
      && typeof renderer.getBlinkWarpTuning === 'function'
      && typeof renderer.setBlinkWarpTuning === 'function'
      && typeof renderer.resetBlinkWarpTuning === 'function'
  );
}

function currentWarpRenderer() {
  const renderer = currentRenderer();
  return hasBlinkWarpApi(renderer) ? renderer : null;
}

function assertCompatibleRenderer() {
  const renderer = currentRenderer();
  if (!renderer) {
    throw new Error('SimplePngRenderer was not available after demo runtime initialization');
  }
  if (!hasBlinkWarpApi(renderer)) {
    throw new Error('AITuber demo runtime is stale (blink warp API missing). Reload this page to fetch the latest JavaScript.');
  }
  return renderer;
}

function setStatus(message, kind = 'ok') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  statusOutput.dataset.kind = kind;
}

function formatAngle(value) {
  return `${Number(value).toFixed(1)}°`;
}

function createAngleControl(side, index, value) {
  const label = document.createElement('label');
  const name = document.createElement('span');
  const input = document.createElement('input');
  const output = document.createElement('output');

  name.textContent = `segment ${index + 1}`;
  input.type = 'range';
  input.min = '-45';
  input.max = '45';
  input.step = '0.5';
  input.value = String(value);
  input.dataset.lidWarpSide = side;
  input.dataset.lidWarpSegment = String(index);
  output.textContent = formatAngle(value);

  input.addEventListener('input', () => {
    const renderer = currentWarpRenderer();
    if (!renderer) return;
    try {
      const tuning = renderer.getBlinkWarpTuning();
      const key = side === 'left' ? 'leftClosedAngles' : 'rightClosedAngles';
      const nextAngles = [...tuning[key]];
      nextAngles[index] = Number(input.value);
      renderer.setBlinkWarpTuning({ [key]: nextAngles });
      output.textContent = formatAngle(input.value);
      setStatus(`${side === 'left' ? '左' : '右'} segment ${index + 1}: ${formatAngle(input.value)}`);
    } catch (error) {
      setStatus(`角度の反映に失敗: ${error.message}`, 'error');
    }
  });

  label.appendChild(name);
  label.appendChild(input);
  label.appendChild(output);
  return label;
}

function renderAngleControls(container, side, values) {
  if (!container) return;
  container.replaceChildren(...values.map((value, index) => createAngleControl(side, index, value)));
}

function syncControls() {
  const renderer = currentWarpRenderer();
  if (!renderer) return;
  const tuning = renderer.getBlinkWarpTuning();

  if (pointCountSelect) pointCountSelect.value = String(tuning.pointCount);
  if (overlapInput) overlapInput.value = String(tuning.overlapPx);
  if (overlapOutput) overlapOutput.textContent = Number(tuning.overlapPx).toFixed(2);
  if (closedScaleYInput) closedScaleYInput.value = String(tuning.closedScaleY);
  if (closedScaleYOutput) closedScaleYOutput.textContent = Number(tuning.closedScaleY).toFixed(2);
  renderAngleControls(leftAnglesContainer, 'left', tuning.leftClosedAngles);
  renderAngleControls(rightAnglesContainer, 'right', tuning.rightClosedAngles);
  setStatus(`${tuning.pointCount}点 / ${tuning.pointCount - 1}segment / overlap ${Number(tuning.overlapPx).toFixed(2)}px / scaleY ${Number(tuning.closedScaleY).toFixed(2)}`);
}

pointCountSelect?.addEventListener('change', () => {
  const renderer = currentWarpRenderer();
  if (!renderer) return;
  try {
    renderer.setBlinkWarpTuning({ pointCount: Number(pointCountSelect.value) });
    syncControls();
  } catch (error) {
    setStatus(`分割点数の反映に失敗: ${error.message}`, 'error');
  }
});

overlapInput?.addEventListener('input', () => {
  const renderer = currentWarpRenderer();
  if (!renderer) return;
  try {
    const tuning = renderer.setBlinkWarpTuning({ overlapPx: Number(overlapInput.value) });
    if (overlapOutput) overlapOutput.textContent = Number(tuning.overlapPx).toFixed(2);
    setStatus(`overlap: ${Number(tuning.overlapPx).toFixed(2)}px`);
  } catch (error) {
    setStatus(`overlapの反映に失敗: ${error.message}`, 'error');
  }
});

closedScaleYInput?.addEventListener('input', () => {
  const renderer = currentWarpRenderer();
  if (!renderer) return;
  try {
    const tuning = renderer.setBlinkWarpTuning({ closedScaleY: Number(closedScaleYInput.value) });
    if (closedScaleYOutput) closedScaleYOutput.textContent = Number(tuning.closedScaleY).toFixed(2);
    setStatus(`closed scaleY: ${Number(tuning.closedScaleY).toFixed(2)}`);
  } catch (error) {
    setStatus(`scaleYの反映に失敗: ${error.message}`, 'error');
  }
});

resetButton?.addEventListener('click', () => {
  const renderer = currentWarpRenderer();
  if (!renderer) return;
  renderer.resetBlinkWarpTuning();
  syncControls();
  setStatus('segment warpをデフォルトに戻しました。');
});

// demo.js owns the Editor JSON remount. Capture the currently tuned warp before
// that handler runs and reapply it to the newly mounted renderer on the next task.
modelJsonApplyButton?.addEventListener('click', () => {
  const snapshot = currentWarpRenderer()?.getBlinkWarpTuning?.();
  if (!snapshot) return;
  window.setTimeout(() => {
    const renderer = currentWarpRenderer();
    if (!renderer) return;
    try {
      renderer.setBlinkWarpTuning(snapshot);
      syncControls();
      setStatus('Editor JSON再読込後もsegment warp設定を維持しました。');
    } catch (error) {
      setStatus(`JSON再読込後のwarp再適用に失敗: ${error.message}`, 'error');
    }
  }, 0);
}, { capture: true });

try {
  assertCompatibleRenderer();
  syncControls();
  window.blinkWarpDemo = Object.freeze({
    get renderer() { return currentWarpRenderer(); },
    syncControls,
  });
} catch (error) {
  setStatus(error.message, 'error');
  window.__aituberDiag?.fail?.('lid warp controls', error.message);
}

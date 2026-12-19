import { gamePointToGaze } from '../src/game-coordinate-to-gaze.js';

function ensureGazeControls() {
  const existing = document.querySelector('#gaze-controls');
  if (existing) return existing;

  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'gaze-controls';
  group.className = 'control-group';
  group.innerHTML = `
    <h3>Gaze preview</h3>
    <label>gazeX <input id="gaze-x" type="range" min="-1" max="1" step="0.05" value="0"><output id="gaze-x-value">0.00</output></label>
    <label>gazeY <input id="gaze-y" type="range" min="-1" max="1" step="0.05" value="0"><output id="gaze-y-value">0.00</output></label>
    <div class="button-row" aria-label="視線プリセット">
      <button type="button" data-gaze-x="-1" data-gaze-y="-1">↖</button>
      <button type="button" data-gaze-x="0" data-gaze-y="-1">↑</button>
      <button type="button" data-gaze-x="1" data-gaze-y="-1">↗</button>
      <button type="button" data-gaze-x="-1" data-gaze-y="0">←</button>
      <button type="button" data-gaze-x="0" data-gaze-y="0">中央</button>
      <button type="button" data-gaze-x="1" data-gaze-y="0">→</button>
      <button type="button" data-gaze-x="-1" data-gaze-y="1">↙</button>
      <button type="button" data-gaze-x="0" data-gaze-y="1">↓</button>
      <button type="button" data-gaze-x="1" data-gaze-y="1">↘</button>
    </div>
    <p class="hint">プレビュー上をタップ / クリックすると、その位置へ視線を向けます。gazeX / gazeY は -1〜1で、中央は 0 / 0。視線移動はblinkのclipとは独立して合成されます。</p>
  `;

  const firstGroup = controls.querySelector('.control-group');
  if (firstGroup?.nextSibling) controls.insertBefore(group, firstGroup.nextSibling);
  else if (firstGroup) controls.appendChild(group);
  else controls.prepend(group);
  return group;
}

ensureGazeControls();

const gazeXInput = document.querySelector('#gaze-x');
const gazeYInput = document.querySelector('#gaze-y');
const gazeXOutput = document.querySelector('#gaze-x-value');
const gazeYOutput = document.querySelector('#gaze-y-value');
const stateOutput = document.querySelector('#state-output');
const stage = document.querySelector('#stage');

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalized(value) {
  const number = Number(value);
  return clamp(Number.isFinite(number) ? number : 0, -1, 1);
}

function currentAvatar() {
  return window.avatarDemo ?? null;
}

function syncControls(state) {
  if (!state) return;
  const gazeX = normalized(state.gazeX);
  const gazeY = normalized(state.gazeY);
  if (gazeXInput && document.activeElement !== gazeXInput) gazeXInput.value = String(gazeX);
  if (gazeYInput && document.activeElement !== gazeYInput) gazeYInput.value = String(gazeY);
  if (gazeXOutput) gazeXOutput.textContent = gazeX.toFixed(2);
  if (gazeYOutput) gazeYOutput.textContent = gazeY.toFixed(2);
  if (stateOutput) stateOutput.textContent = JSON.stringify(state, null, 2);
}

function applyGaze(gazeX, gazeY) {
  const avatar = currentAvatar();
  if (!avatar) throw new Error('AITuber demo avatar is not ready');
  const state = avatar.setState({
    gazeX: normalized(gazeX),
    gazeY: normalized(gazeY),
  });
  syncControls(state);
  return state;
}

function lookAtPoint(point, gameRect, options) {
  const gaze = gamePointToGaze(point, gameRect, options);
  return applyGaze(gaze.gazeX, gaze.gazeY);
}

gazeXInput?.addEventListener('input', () => {
  applyGaze(gazeXInput.value, gazeYInput?.value ?? 0);
});

gazeYInput?.addEventListener('input', () => {
  applyGaze(gazeXInput?.value ?? 0, gazeYInput.value);
});

for (const button of document.querySelectorAll('[data-gaze-x][data-gaze-y]')) {
  button.addEventListener('click', () => {
    applyGaze(button.dataset.gazeX, button.dataset.gazeY);
  });
}

stage?.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  lookAtPoint(
    { x: event.clientX, y: event.clientY },
    stage.getBoundingClientRect(),
  );
});

syncControls(currentAvatar()?.getState());

window.gazeDemo = Object.freeze({
  applyGaze,
  lookAtPoint,
  center() {
    return applyGaze(0, 0);
  },
  sync() {
    const state = currentAvatar()?.getState();
    syncControls(state);
    return state;
  },
});

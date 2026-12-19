import {
  MOTION_PREVIEW_DEFINITIONS,
  normalizeMotionPreviewConfig,
} from './motion-preview-model.js';
import { createMotionPreviewRunner } from './motion-preview-runner.js';
import { ONE_SHOT_MOTION_DEFINITIONS } from '../src/motion/one-shot-motion.js';

// Finite one-shot playback (same shared sampler as Moka Desktop / Live / video). Explicit loop
// "開始" buttons above keep their endless behaviour.
const ONCE_TYPES = Object.freeze(['jump', 'clone']);
const ONCE_EMOTIONS = Object.freeze(['', 'neutral', 'happy', 'surprised', 'curious', 'sad']);

const SPEED_MIN = 0.25;
const SPEED_MAX = 3;
const SPEED_STEP = 0.05;
const WIDTH_MIN = 0;
const WIDTH_MAX = 120;
const WIDTH_STEP = 1;

function ensureControls() {
  const existing = document.querySelector('#motion-preview-controls');
  if (existing) return existing;
  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'motion-preview-controls';
  group.className = 'control-group';
  const motionMarkup = Object.entries(MOTION_PREVIEW_DEFINITIONS).map(([key, definition]) => `
    <h4>${definition.label}</h4>
    <p class="hint">${definition.description}</p>
    <label>速さ
      <input data-motion-preview-speed="${key}" type="range" min="${SPEED_MIN}" max="${SPEED_MAX}" step="${SPEED_STEP}" value="${definition.defaultSpeed}">
      <output data-motion-preview-speed-output="${key}">${definition.defaultSpeed.toFixed(2)}x</output>
    </label>
    <label>幅
      <input data-motion-preview-width="${key}" type="range" min="${WIDTH_MIN}" max="${WIDTH_MAX}" step="${WIDTH_STEP}" value="${definition.defaultWidth}">
      <output data-motion-preview-width-output="${key}">${definition.defaultWidth}px</output>
    </label>
    <div class="button-row">
      <button type="button" data-motion-preview-start="${key}">${definition.label}を開始</button>
    </div>
    ${ONCE_TYPES.includes(key) ? `
    <label>回数
      <input data-motion-preview-cycles="${key}" type="number" min="1" max="${ONE_SHOT_MOTION_DEFINITIONS[key].maxCycles}" step="1" value="1">
    </label>
    <label>表情
      <select data-motion-preview-emotion="${key}">
        ${ONCE_EMOTIONS.map((e) => `<option value="${e}">${e || '変更なし'}</option>`).join('')}
      </select>
    </label>
    <div class="button-row">
      <button type="button" data-motion-preview-once="${key}">${definition.label}を回数指定で1回再生</button>
    </div>` : ''}
  `).join('');

  group.innerHTML = `
    <h3>Motion preview</h3>
    <p class="hint">キャラ全体を動かすdemo専用モーションです。ジャンプと分身の術は全体の平行移動だけ、反復横跳びは小さな頭・体の追従入力も重ねます。1種類ずつ再生します。</p>
    ${motionMarkup}
    <div class="button-row">
      <button type="button" id="motion-preview-stop">モーション停止</button>
    </div>
    <p id="motion-preview-status" class="inline-status" role="status"></p>
    <p class="hint">幅を大きくするとstageの外へはみ出して切れる場合があります。ジャンプと分身の術ではMotion preview由来の追加回転・頭部追従は行いません。</p>
  `;

  const secondaryGroup = controls.querySelector('#secondary-motion-controls');
  if (secondaryGroup?.nextSibling) controls.insertBefore(group, secondaryGroup.nextSibling);
  else if (secondaryGroup) controls.appendChild(group);
  else controls.prepend(group);
  return group;
}

function runtime() {
  const demo = window.blinkDemo;
  return {
    avatar: demo?.avatar ?? null,
    renderer: demo?.renderer ?? null,
    model: demo?.model ?? null,
  };
}

ensureControls();

const statusOutput = document.querySelector('#motion-preview-status');
const stopButton = document.querySelector('#motion-preview-stop');
const configurations = Object.fromEntries(
  Object.entries(MOTION_PREVIEW_DEFINITIONS).map(([key, definition]) => [key, {
    speed: definition.defaultSpeed,
    width: definition.defaultWidth,
  }]),
);

function setStatus(message, kind = '') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  if (kind) statusOutput.dataset.kind = kind;
  else delete statusOutput.dataset.kind;
}

function getConfig(type) {
  const value = configurations[type];
  if (!value) throw new RangeError(`Unknown motion preview type: ${type}`);
  return value;
}

const runner = createMotionPreviewRunner({
  getRuntime: runtime,
  getConfig,
  requestAnimationFrameRef: window.requestAnimationFrame.bind(window),
  cancelAnimationFrameRef: window.cancelAnimationFrame.bind(window),
  onWaiting: () => setStatus('demo runtimeを待っています…'),
  onOnceFinished: (motion) => {
    syncButtons();
    setStatus(`${MOTION_PREVIEW_DEFINITIONS[motion.type].label}: ${motion.cycles}回再生して停止`);
  },
});

function playOnce(type, { cycles = 1, emotion = '' } = {}) {
  const { speed, width } = getConfig(type);
  const normalized = runner.playOnce(type, { speed, width, cycles });
  if (emotion) window.blinkDemo?.avatar?.setState?.({ emotion });
  syncButtons();
  setStatus(`${MOTION_PREVIEW_DEFINITIONS[type].label}: ${normalized.cycles}回再生中`);
  return normalized;
}

function syncButtons() {
  const activeMotion = runner.getActiveMotion();
  for (const button of document.querySelectorAll('[data-motion-preview-start]')) {
    const key = button.dataset.motionPreviewStart;
    const definition = MOTION_PREVIEW_DEFINITIONS[key];
    const active = key === activeMotion;
    button.textContent = active ? `${definition.label}を停止` : `${definition.label}を開始`;
    button.dataset.active = active ? 'true' : 'false';
  }
}

function startMotion(type) {
  const wasActive = runner.getActiveMotion() === type;
  const started = runner.start(type);
  syncButtons();
  setStatus(started
    ? `${MOTION_PREVIEW_DEFINITIONS[type].label}: 再生中`
    : `${MOTION_PREVIEW_DEFINITIONS[type].label}: 停止`);
  return !wasActive && started;
}

function stopMotion() {
  const previous = runner.getActiveMotion();
  const stopped = runner.stop();
  syncButtons();
  setStatus(previous ? `${MOTION_PREVIEW_DEFINITIONS[previous].label}: 停止` : 'モーション停止中');
  return stopped;
}

function updateConfig(type, patch) {
  const next = normalizeMotionPreviewConfig(type, {
    ...getConfig(type),
    ...patch,
  });
  configurations[type] = { speed: next.speed, width: next.width };
  return { ...configurations[type] };
}

for (const input of document.querySelectorAll('[data-motion-preview-speed]')) {
  input.addEventListener('input', () => {
    const type = input.dataset.motionPreviewSpeed;
    try {
      const config = updateConfig(type, { speed: Number(input.value) });
      const output = document.querySelector(`[data-motion-preview-speed-output="${type}"]`);
      if (output) output.textContent = `${config.speed.toFixed(2)}x`;
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

for (const input of document.querySelectorAll('[data-motion-preview-width]')) {
  input.addEventListener('input', () => {
    const type = input.dataset.motionPreviewWidth;
    try {
      const config = updateConfig(type, { width: Number(input.value) });
      const output = document.querySelector(`[data-motion-preview-width-output="${type}"]`);
      if (output) output.textContent = `${Math.round(config.width)}px`;
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

for (const button of document.querySelectorAll('[data-motion-preview-start]')) {
  button.addEventListener('click', () => {
    try {
      startMotion(button.dataset.motionPreviewStart);
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

for (const button of document.querySelectorAll('[data-motion-preview-once]')) {
  button.addEventListener('click', () => {
    const type = button.dataset.motionPreviewOnce;
    try {
      const cycles = Number(document.querySelector(`[data-motion-preview-cycles="${type}"]`)?.value ?? 1);
      const emotion = document.querySelector(`[data-motion-preview-emotion="${type}"]`)?.value ?? '';
      playOnce(type, { cycles, emotion });
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });
}

stopButton?.addEventListener('click', stopMotion);
window.addEventListener('beforeunload', () => runner.destroy(), { once: true });

syncButtons();
setStatus('モーション停止中');

window.motionPreviewDemo = Object.freeze({
  start: startMotion,
  playOnce,
  stop: stopMotion,
  getActiveMotion: () => runner.getActiveMotion(),
  getConfig(type) {
    if (!MOTION_PREVIEW_DEFINITIONS[type]) return null;
    return { ...getConfig(type) };
  },
  setConfig: updateConfig,
});

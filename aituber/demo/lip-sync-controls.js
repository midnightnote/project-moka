import {
  applyAudioMouthOpen,
  normalizedAudioAmplitude,
  smoothAudioAmplitude,
} from '../src/audio-amplitude.js';
import { createSvgMouthDemoModel } from './lip-sync-model.js';
import {
  DEFAULT_LIP_SYNC_TUNING,
  shapeLipSyncAmplitude,
} from './lip-sync-tuning.js';
import {
  captureMouthShapeBase,
  createMouthShapeTunedModel,
  DEFAULT_MOUTH_SHAPE_TUNING,
  normalizeMouthShapeTuning,
} from './mouth-shape-tuning.js';

const diag = window.__aituberDiag ?? { ok() {}, fail() {} };
const controlsRoot = document.querySelector('.controls');
let audioContext = null;
let mediaSource = null;
let analyser = null;
let animationFrame = null;
let objectUrl = null;
let smoothedAmplitude = 0;
let tuning = { ...DEFAULT_LIP_SYNC_TUNING };
let mouthShapeBase = null;
let mouthShapeTuning = { ...DEFAULT_MOUTH_SHAPE_TUNING };
let mouthShapeApplyTimer = null;

const tuningControls = Object.freeze({
  sensitivity: Object.freeze({ id: 'lip-sync-sensitivity', outputId: 'lip-sync-sensitivity-value', digits: 1 }),
  minOpen: Object.freeze({ id: 'lip-sync-min-open', outputId: 'lip-sync-min-open-value', digits: 2 }),
  noiseFloor: Object.freeze({ id: 'lip-sync-noise-floor', outputId: 'lip-sync-noise-floor-value', digits: 3 }),
  attack: Object.freeze({ id: 'lip-sync-attack', outputId: 'lip-sync-attack-value', digits: 2 }),
  release: Object.freeze({ id: 'lip-sync-release', outputId: 'lip-sync-release-value', digits: 2 }),
});

const mouthShapeControls = Object.freeze({
  widthScale: Object.freeze({ id: 'mouth-width-scale', outputId: 'mouth-width-scale-value', digits: 2 }),
  closedDepthScale: Object.freeze({ id: 'mouth-closed-depth-scale', outputId: 'mouth-closed-depth-scale-value', digits: 2 }),
  maxOpenScale: Object.freeze({ id: 'mouth-max-open-scale', outputId: 'mouth-max-open-scale-value', digits: 2 }),
});

function currentAvatar() {
  return window.avatarDemo ?? null;
}

function syncDemoStateUi(state) {
  const stateOutput = document.querySelector('#state-output');
  if (stateOutput) stateOutput.textContent = JSON.stringify(state, null, 2);

  const mouthSlider = document.querySelector('[data-state-key="mouthOpen"]');
  if (mouthSlider && document.activeElement !== mouthSlider) {
    mouthSlider.value = String(state.mouthOpen);
  }

  const speakingToggle = document.querySelector('[data-state-key="speaking"]');
  if (speakingToggle && document.activeElement !== speakingToggle) {
    speakingToggle.checked = Boolean(state.speaking);
  }
}

function applyMouthOpen(value) {
  const avatar = currentAvatar();
  if (!avatar) return;
  const state = applyAudioMouthOpen(avatar, value);
  syncDemoStateUi(state);

  const output = document.querySelector('#lip-sync-amplitude');
  if (output) output.textContent = value.toFixed(2);
}

function setSpeaking(speaking) {
  const avatar = currentAvatar();
  if (!avatar) return;
  const state = avatar.setState({ speaking: Boolean(speaking) });
  syncDemoStateUi(state);
}

function updateRawAmplitude(value) {
  const output = document.querySelector('#lip-sync-raw-amplitude');
  if (output) output.textContent = value.toFixed(2);
}

function closeMouth() {
  if (animationFrame != null) {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
  smoothedAmplitude = 0;
  updateRawAmplitude(0);
  applyMouthOpen(0);
  setSpeaking(false);
}

function ensureSvgMouth() {
  const model = window.blinkDemo?.model;
  if (!model) throw new Error('AITuber demo model is not ready');
  const mouth = model.layout?.parts?.find((part) => part.id === 'mouth');
  if (mouth?.renderType === 'mouth') return;

  const upgradedModel = createSvgMouthDemoModel(model);
  window.blinkDemo.loadModelJson(JSON.stringify(upgradedModel));
}

function installMarkup() {
  if (!controlsRoot || document.querySelector('#lip-sync-audio')) return;
  const group = document.createElement('div');
  group.className = 'control-group';
  group.id = 'lip-sync-controls';
  group.innerHTML = `
    <h3>Audio lip sync</h3>
    <label class="stacked">
      <span>音声ファイル</span>
      <input id="lip-sync-file" type="file" accept="audio/*">
    </label>
    <audio id="lip-sync-audio" controls preload="metadata" style="width: 100%;"></audio>

    <label>
      音声感度
      <input id="lip-sync-sensitivity" type="range" min="0.5" max="4" step="0.1" value="${DEFAULT_LIP_SYNC_TUNING.sensitivity}">
      <output id="lip-sync-sensitivity-value">${DEFAULT_LIP_SYNC_TUNING.sensitivity.toFixed(1)}</output>
    </label>
    <label>
      発話時の最低開き
      <input id="lip-sync-min-open" type="range" min="0" max="0.6" step="0.01" value="${DEFAULT_LIP_SYNC_TUNING.minOpen}">
      <output id="lip-sync-min-open-value">${DEFAULT_LIP_SYNC_TUNING.minOpen.toFixed(2)}</output>
    </label>
    <label>
      ノイズしきい値
      <input id="lip-sync-noise-floor" type="range" min="0" max="0.05" step="0.001" value="${DEFAULT_LIP_SYNC_TUNING.noiseFloor}">
      <output id="lip-sync-noise-floor-value">${DEFAULT_LIP_SYNC_TUNING.noiseFloor.toFixed(3)}</output>
    </label>
    <label>
      開く速さ
      <input id="lip-sync-attack" type="range" min="0.05" max="1" step="0.05" value="${DEFAULT_LIP_SYNC_TUNING.attack}">
      <output id="lip-sync-attack-value">${DEFAULT_LIP_SYNC_TUNING.attack.toFixed(2)}</output>
    </label>
    <label>
      閉じる速さ
      <input id="lip-sync-release" type="range" min="0.05" max="1" step="0.05" value="${DEFAULT_LIP_SYNC_TUNING.release}">
      <output id="lip-sync-release-value">${DEFAULT_LIP_SYNC_TUNING.release.toFixed(2)}</output>
    </label>

    <h4>口の形</h4>
    <label>
      口の横幅
      <input id="mouth-width-scale" type="range" min="0.6" max="3" step="0.05" value="${DEFAULT_MOUTH_SHAPE_TUNING.widthScale}">
      <output id="mouth-width-scale-value">${DEFAULT_MOUTH_SHAPE_TUNING.widthScale.toFixed(2)}</output>
    </label>
    <label>
      閉口カーブ深さ
      <input id="mouth-closed-depth-scale" type="range" min="0.25" max="4" step="0.05" value="${DEFAULT_MOUTH_SHAPE_TUNING.closedDepthScale}">
      <output id="mouth-closed-depth-scale-value">${DEFAULT_MOUTH_SHAPE_TUNING.closedDepthScale.toFixed(2)}</output>
    </label>
    <label>
      最大開口（縦幅）
      <input id="mouth-max-open-scale" type="range" min="0.6" max="2.5" step="0.05" value="${DEFAULT_MOUTH_SHAPE_TUNING.maxOpenScale}">
      <output id="mouth-max-open-scale-value">${DEFAULT_MOUTH_SHAPE_TUNING.maxOpenScale.toFixed(2)}</output>
    </label>

    <button id="lip-sync-tuning-reset" type="button">調整値を初期値に戻す</button>

    <label>raw amplitude <span></span><output id="lip-sync-raw-amplitude">0.00</output></label>
    <label>mouthOpen <span></span><output id="lip-sync-amplitude">0.00</output></label>
    <p id="lip-sync-status" class="inline-status" role="status">音声を選ぶと再生中の振幅で口が動きます。</p>
    <p class="hint">「口の横幅」「閉口カーブ深さ」「最大開口（縦幅）」で口の見た目を調整できます。通常時をもっとニコニコにしたい場合は「閉口カーブ深さ」を上げてください。動きが小さい場合は「音声感度」と「発話時の最低開き」を上げ、ノイズで口が動く場合は「ノイズしきい値」を上げます。</p>
  `;

  const avatarStateHeading = controlsRoot.querySelector('h2');
  avatarStateHeading?.insertAdjacentElement('afterend', group);
}

function syncTuningUi() {
  for (const [key, config] of Object.entries(tuningControls)) {
    const input = document.querySelector(`#${config.id}`);
    const output = document.querySelector(`#${config.outputId}`);
    if (input) input.value = String(tuning[key]);
    if (output) output.textContent = Number(tuning[key]).toFixed(config.digits);
  }
}

function syncMouthShapeUi() {
  for (const [key, config] of Object.entries(mouthShapeControls)) {
    const input = document.querySelector(`#${config.id}`);
    const output = document.querySelector(`#${config.outputId}`);
    if (input) input.value = String(mouthShapeTuning[key]);
    if (output) output.textContent = Number(mouthShapeTuning[key]).toFixed(config.digits);
  }
}

function snapshotRendererTuning(renderer) {
  if (!renderer) return null;
  return {
    blink: typeof renderer.getBlinkTuning === 'function'
      ? renderer.getBlinkTuning()
      : null,
    blinkWarp: typeof renderer.getBlinkWarpTuning === 'function'
      ? renderer.getBlinkWarpTuning()
      : null,
  };
}

function restoreRendererTuning(snapshot) {
  if (!snapshot) return;
  const renderer = window.blinkDemo?.renderer;
  if (!renderer) return;

  if (snapshot.blink && typeof renderer.setBlinkTuning === 'function') {
    renderer.setBlinkTuning({
      leftClosedOffsetY: snapshot.blink.leftClosedOffsetY,
      rightClosedOffsetY: snapshot.blink.rightClosedOffsetY,
    });
  }
  if (snapshot.blinkWarp && typeof renderer.setBlinkWarpTuning === 'function') {
    renderer.setBlinkWarpTuning(snapshot.blinkWarp);
  }
  window.blinkWarpDemo?.syncControls?.();
}

function applyMouthShapeTuning() {
  const demo = window.blinkDemo;
  if (!demo?.model || !mouthShapeBase) return;
  const rendererTuning = snapshotRendererTuning(demo.renderer);
  const tunedModel = createMouthShapeTunedModel(demo.model, mouthShapeBase, mouthShapeTuning);
  demo.loadModelJson(JSON.stringify(tunedModel));
  restoreRendererTuning(rendererTuning);
}

function scheduleMouthShapeApply() {
  if (mouthShapeApplyTimer != null) window.clearTimeout(mouthShapeApplyTimer);
  mouthShapeApplyTimer = window.setTimeout(() => {
    mouthShapeApplyTimer = null;
    try {
      applyMouthShapeTuning();
    } catch (error) {
      setStatus(`口形状の反映失敗: ${error.message}`, 'error');
      diag.fail('mouth shape tuning', error.stack || error.message || error);
    }
  }, 120);
}

function flushMouthShapeApply() {
  if (mouthShapeApplyTimer != null) {
    window.clearTimeout(mouthShapeApplyTimer);
    mouthShapeApplyTimer = null;
  }
  applyMouthShapeTuning();
}

function bindTuningControls() {
  for (const [key, config] of Object.entries(tuningControls)) {
    const input = document.querySelector(`#${config.id}`);
    const output = document.querySelector(`#${config.outputId}`);
    if (!input) throw new Error(`lip sync tuning control is missing: ${config.id}`);

    input.addEventListener('input', () => {
      tuning = {
        ...tuning,
        [key]: Number(input.value),
      };
      if (output) output.textContent = Number(tuning[key]).toFixed(config.digits);
    });
  }
}

function bindMouthShapeControls() {
  for (const [key, config] of Object.entries(mouthShapeControls)) {
    const input = document.querySelector(`#${config.id}`);
    const output = document.querySelector(`#${config.outputId}`);
    if (!input) throw new Error(`mouth shape tuning control is missing: ${config.id}`);

    input.addEventListener('input', () => {
      mouthShapeTuning = normalizeMouthShapeTuning({
        ...mouthShapeTuning,
        [key]: Number(input.value),
      });
      if (output) output.textContent = Number(mouthShapeTuning[key]).toFixed(config.digits);
      scheduleMouthShapeApply();
    });

    input.addEventListener('change', () => {
      try {
        flushMouthShapeApply();
      } catch (error) {
        setStatus(`口形状の反映失敗: ${error.message}`, 'error');
        diag.fail('mouth shape tuning', error.stack || error.message || error);
      }
    });
  }
}

function bindResetControl() {
  document.querySelector('#lip-sync-tuning-reset')?.addEventListener('click', () => {
    tuning = { ...DEFAULT_LIP_SYNC_TUNING };
    mouthShapeTuning = { ...DEFAULT_MOUTH_SHAPE_TUNING };
    syncTuningUi();
    syncMouthShapeUi();
    try {
      flushMouthShapeApply();
    } catch (error) {
      setStatus(`口形状の初期化失敗: ${error.message}`, 'error');
      diag.fail('mouth shape reset', error.stack || error.message || error);
    }
  });
}

async function ensureAnalyser(audio) {
  if (analyser) return analyser;
  const AudioContextCtor = window.AudioContext ?? window.webkitAudioContext;
  if (!AudioContextCtor) throw new Error('Web Audio API is not supported in this browser');

  audioContext = new AudioContextCtor();
  mediaSource = audioContext.createMediaElementSource(audio);
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0;
  mediaSource.connect(analyser);
  analyser.connect(audioContext.destination);
  return analyser;
}

function startAmplitudeLoop(audio) {
  if (!analyser || audio.paused || audio.ended) {
    closeMouth();
    return;
  }

  const samples = new Float32Array(analyser.fftSize);
  const renderFrame = () => {
    if (audio.paused || audio.ended) {
      closeMouth();
      return;
    }
    analyser.getFloatTimeDomainData(samples);
    const normalizedAmplitude = normalizedAudioAmplitude(samples, {
      noiseFloor: tuning.noiseFloor,
    });
    const shapedAmplitude = shapeLipSyncAmplitude(normalizedAmplitude, tuning);
    smoothedAmplitude = smoothAudioAmplitude(smoothedAmplitude, shapedAmplitude, {
      attack: tuning.attack,
      release: tuning.release,
    });
    updateRawAmplitude(normalizedAmplitude);
    applyMouthOpen(smoothedAmplitude);
    animationFrame = window.requestAnimationFrame(renderFrame);
  };
  renderFrame();
}

function setStatus(message, kind = 'ok') {
  const status = document.querySelector('#lip-sync-status');
  if (!status) return;
  status.textContent = message;
  status.dataset.kind = kind;
}

function bindAudioControls() {
  const fileInput = document.querySelector('#lip-sync-file');
  const audio = document.querySelector('#lip-sync-audio');
  if (!fileInput || !audio) throw new Error('lip sync demo controls were not created');

  fileInput.addEventListener('change', () => {
    closeMouth();
    audio.pause();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    const [file] = fileInput.files ?? [];
    if (!file) {
      audio.removeAttribute('src');
      audio.load();
      setStatus('音声ファイルを選択してください。');
      return;
    }
    objectUrl = URL.createObjectURL(file);
    audio.src = objectUrl;
    audio.load();
    setStatus(`${file.name} を読み込みました。再生すると口が動きます。`);
  });

  audio.addEventListener('play', async () => {
    try {
      await ensureAnalyser(audio);
      if (audioContext.state === 'suspended') await audioContext.resume();
      if (animationFrame != null) window.cancelAnimationFrame(animationFrame);
      setSpeaking(true);
      startAmplitudeLoop(audio);
      setStatus('音量連動リップシンク中');
    } catch (error) {
      closeMouth();
      setStatus(`リップシンク開始失敗: ${error.message}`, 'error');
      diag.fail('lip sync', error.stack || error.message || error);
    }
  });

  for (const eventName of ['pause', 'ended', 'emptied', 'error']) {
    audio.addEventListener(eventName, closeMouth);
  }
}

try {
  ensureSvgMouth();
  mouthShapeBase = captureMouthShapeBase(window.blinkDemo.model);
  installMarkup();
  bindTuningControls();
  bindMouthShapeControls();
  bindResetControl();
  applyMouthShapeTuning();
  bindAudioControls();
  closeMouth();
  diag.ok('lip sync controls', 'SVG mouth, mouth-shape tuning, and amplitude-driven controls initialized');
} catch (error) {
  closeMouth();
  diag.fail('lip sync controls', error.stack || error.message || error);
}

window.addEventListener('beforeunload', () => {
  closeMouth();
  if (mouthShapeApplyTimer != null) window.clearTimeout(mouthShapeApplyTimer);
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  audioContext?.close?.();
}, { once: true });

window.lipSyncDemo = Object.freeze({
  getSnapshot() {
    return {
      tuning: { ...tuning },
      mouthShape: { ...mouthShapeTuning },
    };
  },
});
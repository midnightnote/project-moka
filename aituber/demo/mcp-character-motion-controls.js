import {
  normalizeMcpCharacterMotionProfile,
  sampleMcpCharacterMotion,
} from '../src/mcp-character-motion.js';

const PROFILE_URL = '../mcp-character-motion-profile.json';
const DEFAULT_DURATION_MS = 1000;

function ensureControls(profile) {
  const existing = document.querySelector('#mcp-character-motion-controls');
  if (existing) return existing;
  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const options = Object.entries(profile.motions)
    .map(([id, motion]) => `<option value="${id}">${motion.label}</option>`)
    .join('');
  const group = document.createElement('div');
  group.id = 'mcp-character-motion-controls';
  group.className = 'control-group';
  group.innerHTML = `
    <h3>MCP character motion</h3>
    <p class="hint">8種類のプリセットから動きを選び、長さ・強さ・目線を変えて試せます。MCPへの接続は不要です。</p>
    <label>motion
      <select id="mcp-motion-select">${options}</select>
      <span></span>
    </label>
    <label>再生時間 (ms)
      <input id="mcp-motion-duration" type="number" min="200" max="4000" step="50" value="${DEFAULT_DURATION_MS}">
      <span></span>
    </label>
    <label>motion強度
      <input id="mcp-motion-intensity" type="range" min="0" max="2" step="0.05" value="1">
      <output id="mcp-motion-intensity-output">1.00x</output>
    </label>
    <label>preview X (px)
      <input id="mcp-motion-x" type="range" min="-120" max="120" step="1" value="0">
      <output id="mcp-motion-x-output">0px</output>
    </label>
    <label>preview Y (px)
      <input id="mcp-motion-y" type="range" min="-120" max="120" step="1" value="0">
      <output id="mcp-motion-y-output">0px</output>
    </label>
    <label>preview scale
      <input id="mcp-motion-scale" type="range" min="0.6" max="1.5" step="0.05" value="1">
      <output id="mcp-motion-scale-output">1.00x</output>
    </label>
    <label>gaze X override
      <input id="mcp-motion-gaze-x" type="range" min="-1" max="1" step="0.05" value="0">
      <output id="mcp-motion-gaze-x-output">profile</output>
    </label>
    <label>gaze Y override
      <input id="mcp-motion-gaze-y" type="range" min="-1" max="1" step="0.05" value="0">
      <output id="mcp-motion-gaze-y-output">profile</output>
    </label>
    <label>gaze override
      <input id="mcp-motion-gaze-override" type="checkbox">
      <span>OFFならprofile値</span>
    </label>
    <label>expression override
      <select id="mcp-motion-emotion">
        <option value="">profile値</option>
        <option value="neutral">neutral</option>
        <option value="happy">happy</option>
        <option value="surprised">surprised</option>
        <option value="curious">curious</option>
        <option value="sad">sad</option>
      </select>
      <span></span>
    </label>
    <div class="button-row">
      <button type="button" id="mcp-motion-play">選択motionを再生</button>
      <button type="button" id="mcp-motion-stop">停止</button>
    </div>
    <p id="mcp-motion-description" class="hint"></p>
    <p id="mcp-motion-status" class="inline-status" role="status"></p>
  `;
  controls.appendChild(group);
  return group;
}

function runtime() {
  const demo = window.blinkDemo;
  return {
    avatar: demo?.avatar ?? null,
    renderer: demo?.renderer ?? null,
  };
}

const response = await fetch(PROFILE_URL, { cache: 'no-store' });
if (!response.ok) throw new Error(`MCP motion profile HTTP ${response.status}`);
const profile = normalizeMcpCharacterMotionProfile(await response.json());
ensureControls(profile);

const select = document.querySelector('#mcp-motion-select');
const durationInput = document.querySelector('#mcp-motion-duration');
const intensityInput = document.querySelector('#mcp-motion-intensity');
const xInput = document.querySelector('#mcp-motion-x');
const yInput = document.querySelector('#mcp-motion-y');
const scaleInput = document.querySelector('#mcp-motion-scale');
const gazeXInput = document.querySelector('#mcp-motion-gaze-x');
const gazeYInput = document.querySelector('#mcp-motion-gaze-y');
const gazeOverride = document.querySelector('#mcp-motion-gaze-override');
const emotionInput = document.querySelector('#mcp-motion-emotion');
const description = document.querySelector('#mcp-motion-description');
const status = document.querySelector('#mcp-motion-status');

let frameHandle = null;
let startedAt = null;
let active = false;
let boundRoot = null;
let originalTranslate = '';
let originalScale = '';
let baseState = null;

function setStatus(message, kind = '') {
  if (!status) return;
  status.textContent = message;
  if (kind) status.dataset.kind = kind;
  else delete status.dataset.kind;
}

function selectedMotion() {
  return profile.motions[select?.value] ? select.value : Object.keys(profile.motions)[0];
}

function updateDescription() {
  const motion = profile.motions[selectedMotion()];
  if (description) description.textContent = `${motion.label}: ${motion.description} / expression=${motion.emotion} gaze=(${motion.gazeX}, ${motion.gazeY})`;
}

function syncOutputs() {
  document.querySelector('#mcp-motion-intensity-output').textContent = `${Number(intensityInput.value).toFixed(2)}x`;
  document.querySelector('#mcp-motion-x-output').textContent = `${Math.round(Number(xInput.value))}px`;
  document.querySelector('#mcp-motion-y-output').textContent = `${Math.round(Number(yInput.value))}px`;
  document.querySelector('#mcp-motion-scale-output').textContent = `${Number(scaleInput.value).toFixed(2)}x`;
  document.querySelector('#mcp-motion-gaze-x-output').textContent = gazeOverride.checked ? Number(gazeXInput.value).toFixed(2) : 'profile';
  document.querySelector('#mcp-motion-gaze-y-output').textContent = gazeOverride.checked ? Number(gazeYInput.value).toFixed(2) : 'profile';
}

function restore() {
  if (frameHandle != null) cancelAnimationFrame(frameHandle);
  frameHandle = null;
  active = false;
  startedAt = null;
  if (boundRoot) {
    boundRoot.style.translate = originalTranslate;
    boundRoot.style.scale = originalScale;
    delete boundRoot.dataset.mcpCharacterMotion;
  }
  const current = runtime();
  if (baseState && current.renderer?.applyState) {
    try { current.renderer.applyState(baseState); } catch {}
  }
  boundRoot = null;
  baseState = null;
}

function frame(timestamp) {
  if (!active) return;
  const current = runtime();
  const root = current.renderer?.getOutputElement?.();
  if (!current.avatar?.getState || !current.renderer?.applyState || !root) {
    frameHandle = requestAnimationFrame(frame);
    return;
  }
  if (!boundRoot) {
    boundRoot = root;
    originalTranslate = root.style.translate ?? '';
    originalScale = root.style.scale ?? '';
    baseState = current.avatar.getState();
  }
  if (startedAt == null) startedAt = timestamp;
  const durationMs = Math.max(200, Number(durationInput.value) || DEFAULT_DURATION_MS);
  const elapsedMs = timestamp - startedAt;
  const sample = sampleMcpCharacterMotion(
    profile,
    selectedMotion(),
    elapsedMs,
    durationMs,
    { intensity: Number(intensityInput.value) },
  );
  root.style.translate = `${Number(xInput.value)}px ${Number(yInput.value)}px`;
  root.style.scale = String(Number(scaleInput.value));
  root.dataset.mcpCharacterMotion = sample.motionId;
  current.renderer.applyState({
    ...baseState,
    emotion: emotionInput.value || sample.emotion,
    gazeX: gazeOverride.checked ? Number(gazeXInput.value) : sample.gazeX,
    gazeY: gazeOverride.checked ? Number(gazeYInput.value) : sample.gazeY,
    headX: (Number(baseState.headX) || 0) + sample.headX,
    headY: (Number(baseState.headY) || 0) + sample.headY,
    headRotation: (Number(baseState.headRotation) || 0) + sample.headRotation,
    bodyRotation: (Number(baseState.bodyRotation) || 0) + sample.bodyRotation,
  });
  if (elapsedMs >= durationMs) {
    restore();
    setStatus(`${profile.motions[sample.motionId].label}: 再生完了`);
    return;
  }
  frameHandle = requestAnimationFrame(frame);
}

function play() {
  restore();
  active = true;
  setStatus(`${profile.motions[selectedMotion()].label}: 再生中`);
  frameHandle = requestAnimationFrame(frame);
}

document.querySelector('#mcp-motion-play')?.addEventListener('click', play);
document.querySelector('#mcp-motion-stop')?.addEventListener('click', () => {
  restore();
  setStatus('MCP motion停止中');
});
select?.addEventListener('change', updateDescription);
for (const input of [intensityInput, xInput, yInput, scaleInput, gazeXInput, gazeYInput, gazeOverride]) {
  input?.addEventListener('input', syncOutputs);
  input?.addEventListener('change', syncOutputs);
}
window.addEventListener('beforeunload', restore, { once: true });

updateDescription();
syncOutputs();
setStatus('MCP motion停止中');

window.mcpCharacterMotionDemo = Object.freeze({
  profile,
  play,
  stop: restore,
  sample(motionId, elapsedMs, durationMs = DEFAULT_DURATION_MS) {
    return sampleMcpCharacterMotion(profile, motionId, elapsedMs, durationMs);
  },
  getSettings() {
    return {
      motionId: selectedMotion(),
      durationMs: Math.max(200, Number(durationInput.value) || DEFAULT_DURATION_MS),
      intensity: Number(intensityInput.value),
      previewX: Number(xInput.value),
      previewY: Number(yInput.value),
      previewScale: Number(scaleInput.value),
      gazeOverrideEnabled: Boolean(gazeOverride.checked),
      gazeX: Number(gazeXInput.value),
      gazeY: Number(gazeYInput.value),
      emotionOverride: emotionInput.value || null,
    };
  },
});

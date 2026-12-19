const SNAPSHOT_SCHEMA_VERSION = 1;

function ensureControls() {
  const existing = document.querySelector('#demo-settings-export-controls');
  if (existing) return existing;
  const controls = document.querySelector('.controls');
  if (!controls) throw new Error('AITuber demo controls container was not found');

  const group = document.createElement('div');
  group.id = 'demo-settings-export-controls';
  group.className = 'control-group';
  group.innerHTML = `
    <h3>設定JSON一括出力</h3>
    <p class="hint">demo上で調整できる設定値をひとつのJSONへまとめて出力します。action button・status表示・diagnostics・Editor JSON貼り付け本文自体は含みません。runtime remount後も現在値を反映します。</p>
    <div class="button-row" aria-label="設定JSON操作">
      <button type="button" id="demo-settings-export-generate">設定JSONを生成</button>
      <button type="button" id="demo-settings-export-copy">JSONをコピー</button>
    </div>
    <p id="demo-settings-export-status" class="inline-status" role="status"></p>
    <pre id="demo-settings-export-output"></pre>
  `;
  controls.appendChild(group);
  return group;
}

function currentRenderer() {
  return window.blinkDemo?.renderer ?? null;
}

function currentAvatar() {
  return window.avatarDemo ?? null;
}

function safeCall(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}

function buildAvatarStateSection() {
  const state = safeCall(() => currentAvatar()?.getState?.());
  return state ? { ...state } : null;
}

function buildBlinkSection() {
  const demo = window.blinkDemo;
  const renderer = currentRenderer();
  return {
    autoBlinkEnabled: Boolean(demo?.autoBlinkEnabled),
    slowPreviewEnabled: Boolean(demo?.slowBlinkEnabled),
    timing: safeCall(() => demo?.getTiming?.()),
    rendererTuning: safeCall(() => renderer?.getBlinkTuning?.()),
    upperLidWarp: safeCall(() => renderer?.getBlinkWarpTuning?.()),
  };
}

function buildEmotionSection() {
  const demo = window.emotionDemo;
  return {
    current: safeCall(() => demo?.getEmotion?.()),
    presets: safeCall(() => demo?.getPresets?.()),
  };
}

function buildGazeSection() {
  const state = safeCall(() => currentAvatar()?.getState?.());
  return {
    gazeX: Number(state?.gazeX) || 0,
    gazeY: Number(state?.gazeY) || 0,
  };
}

function buildBreathingSection() {
  const renderer = currentRenderer();
  return {
    tuning: safeCall(() => renderer?.getBreathingTuning?.()),
    running: Boolean(safeCall(() => renderer?.isBreathing?.())),
  };
}

function buildLipSyncSection() {
  return safeCall(() => window.lipSyncDemo?.getSnapshot?.());
}

function buildMotionPreviewSection() {
  const demo = window.motionPreviewDemo;
  if (typeof demo?.getConfig !== 'function') return null;
  return {
    clone: safeCall(() => demo.getConfig('clone')),
    jump: safeCall(() => demo.getConfig('jump')),
    shuttle: safeCall(() => demo.getConfig('shuttle')),
  };
}

function buildMcpCharacterMotionSection() {
  return safeCall(() => window.mcpCharacterMotionDemo?.getSettings?.());
}

function getSnapshot() {
  const renderer = currentRenderer();
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    avatarState: buildAvatarStateSection(),
    blink: buildBlinkSection(),
    emotion: buildEmotionSection(),
    gaze: buildGazeSection(),
    breathing: buildBreathingSection(),
    headMotion: safeCall(() => renderer?.getHeadMotionTuning?.()),
    secondaryMotion: safeCall(() => renderer?.getSecondaryMotionTuning?.()),
    hairIdle: safeCall(() => renderer?.getHairIdleTuning?.()),
    hairWarp: safeCall(() => renderer?.getHairWarpTuning?.()),
    accessoryWarp: safeCall(() => renderer?.getAccessoryWarpTuning?.()),
    lipSync: buildLipSyncSection(),
    motionPreview: buildMotionPreviewSection(),
    mcpCharacterMotion: buildMcpCharacterMotionSection(),
  };
}

const group = ensureControls();
const generateButton = group.querySelector('#demo-settings-export-generate');
const copyButton = group.querySelector('#demo-settings-export-copy');
const statusOutput = group.querySelector('#demo-settings-export-status');
const outputElement = group.querySelector('#demo-settings-export-output');

function setStatus(message, kind = '') {
  if (!statusOutput) return;
  statusOutput.textContent = message;
  if (kind) statusOutput.dataset.kind = kind;
  else delete statusOutput.dataset.kind;
}

function renderSnapshot() {
  const snapshot = getSnapshot();
  if (outputElement) outputElement.textContent = JSON.stringify(snapshot, null, 2);
  return snapshot;
}

generateButton?.addEventListener('click', () => {
  try {
    renderSnapshot();
    setStatus('設定JSONを生成しました。');
  } catch (error) {
    setStatus(`設定JSONの生成に失敗: ${error.message}`, 'error');
  }
});

copyButton?.addEventListener('click', async () => {
  try {
    const snapshot = renderSnapshot();
    const text = JSON.stringify(snapshot, null, 2);
    if (!navigator.clipboard?.writeText) {
      throw new Error('このブラウザはクリップボードコピーに対応していません');
    }
    await navigator.clipboard.writeText(text);
    setStatus('JSONをクリップボードへコピーしました。');
  } catch (error) {
    setStatus(`コピーに失敗: ${error.message}`, 'error');
  }
});

renderSnapshot();

window.demoSettingsExportDemo = Object.freeze({
  getSnapshot,
  generate: renderSnapshot,
});

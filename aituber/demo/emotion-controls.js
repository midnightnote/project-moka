import { AVATAR_EMOTIONS } from '../src/index.js';

const STORAGE_KEY = 'moup.aituber.emotion-presets.v1';

const EMOTION_LABELS = Object.freeze({
  neutral: 'neutral / 通常',
  happy: 'happy / うれしい',
  surprised: 'surprised / びっくり',
  curious: 'curious / 気になる',
  sad: 'sad / かなしい',
});

const PART_FIELDS = Object.freeze([
  { key: 'eyebrowLeft', title: 'Eyebrow left', label: 'left' },
  { key: 'eyebrowRight', title: 'Eyebrow right', label: 'right' },
  { key: 'upperLidLeft', title: 'Upper lid left', label: 'left' },
  { key: 'upperLidRight', title: 'Upper lid right', label: 'right' },
  { key: 'lowerLidLeft', title: 'Lower lid left', label: 'left' },
  { key: 'lowerLidRight', title: 'Lower lid right', label: 'right' },
]);

// Self-driven reciprocating ("ping-pong") oscillation: each part loops
// start -> end -> start forever over `durationMs` (one-way trip). `withPosition`
// parts additionally expose optional start/end x/y; flower's existing
// root-to-tip warp pipeline only consumes an angle, so its position fields are
// intentionally not exposed here (angle is the minimum required by design).
const OSCILLATION_PART_FIELDS = Object.freeze([
  { key: 'earLeft', title: 'Ear left', withPosition: true },
  { key: 'earRight', title: 'Ear right', withPosition: true },
  { key: 'flower', title: 'Flower', withPosition: false },
  { key: 'tail', title: 'Tail', withPosition: true },
]);

const PARAMETER_GROUPS = Object.freeze([
  {
    title: 'Eyes',
    fields: [
      { path: 'eyeOpen', label: 'eyeOpen (0=closed / 1=open)', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    title: 'Mouth',
    fields: [
      { path: 'mouth.curveScale', label: 'mouth.curveScale (+ smile / - frown)', min: -2, max: 2, step: 0.05 },
      { path: 'mouth.widthScale', label: 'mouth.widthScale', min: 0.5, max: 1.5, step: 0.01 },
    ],
  },
  {
    title: 'Head',
    fields: [
      { path: 'head.x', label: 'head.x', min: -0.15, max: 0.15, step: 0.001 },
      { path: 'head.y', label: 'head.y', min: -0.15, max: 0.15, step: 0.001 },
      { path: 'head.rotation', label: 'head.rotation', min: -25, max: 25, step: 0.1 },
    ],
  },
  {
    title: 'Gaze',
    fields: [
      { path: 'gaze.x', label: 'gaze.x', min: -1, max: 1, step: 0.01 },
      { path: 'gaze.y', label: 'gaze.y', min: -1, max: 1, step: 0.01 },
    ],
  },
  {
    title: 'Iris size',
    fields: [
      { path: 'irisLeft.scale', label: 'left.scale', min: 0.5, max: 1.5, step: 0.01 },
      { path: 'irisRight.scale', label: 'right.scale', min: 0.5, max: 1.5, step: 0.01 },
    ],
  },
  {
    title: 'Ear left',
    fields: [
      { path: 'earLeft.x', label: 'left.x', min: -60, max: 60, step: 0.1 },
      { path: 'earLeft.y', label: 'left.y', min: -60, max: 60, step: 0.1 },
      { path: 'earLeft.rotation', label: 'left.rotation', min: -45, max: 45, step: 0.5 },
    ],
  },
  {
    title: 'Ear right',
    fields: [
      { path: 'earRight.x', label: 'right.x', min: -60, max: 60, step: 0.1 },
      { path: 'earRight.y', label: 'right.y', min: -60, max: 60, step: 0.1 },
      { path: 'earRight.rotation', label: 'right.rotation', min: -45, max: 45, step: 0.5 },
    ],
  },
  {
    title: 'Tail',
    fields: [
      { path: 'tail.x', label: 'tail.x', min: -60, max: 60, step: 0.1 },
      { path: 'tail.y', label: 'tail.y', min: -60, max: 60, step: 0.1 },
    ],
  },
  ...PART_FIELDS.map(({ key, title, label }) => ({
    title,
    fields: [
      { path: `${key}.x`, label: `${label}.x`, min: -30, max: 30, step: 0.1 },
      { path: `${key}.y`, label: `${label}.y`, min: -30, max: 30, step: 0.1 },
      { path: `${key}.rotation`, label: `${label}.rotation`, min: -45, max: 45, step: 0.5 },
    ],
  })),
  ...OSCILLATION_PART_FIELDS.map(({ key, title, withPosition }) => ({
    title: `${title} oscillation（往復自走モーション）`,
    oscillationPart: key,
    fields: [
      { path: `oscillation.${key}.startAngle`, label: 'startAngle (deg)', min: -45, max: 45, step: 0.5 },
      { path: `oscillation.${key}.endAngle`, label: 'endAngle (deg)', min: -45, max: 45, step: 0.5 },
      { path: `oscillation.${key}.durationMs`, label: 'durationMs (one-way)', min: 50, max: 5000, step: 10 },
      ...(withPosition ? [
        { path: `oscillation.${key}.startX`, label: 'startX (px)', min: -30, max: 30, step: 0.5 },
        { path: `oscillation.${key}.startY`, label: 'startY (px)', min: -30, max: 30, step: 0.5 },
        { path: `oscillation.${key}.endX`, label: 'endX (px)', min: -30, max: 30, step: 0.5 },
        { path: `oscillation.${key}.endY`, label: 'endY (px)', min: -30, max: 30, step: 0.5 },
      ] : []),
    ],
  })),
]);

function syncStateOutput(documentRef, state) {
  const output = documentRef.querySelector('#state-output');
  if (output) output.textContent = JSON.stringify(state, null, 2);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readPath(object, path) {
  return path.split('.').reduce((value, key) => value?.[key], object);
}

function writePath(object, path, value) {
  const keys = path.split('.');
  let target = object;
  for (const key of keys.slice(0, -1)) {
    target[key] ??= {};
    target = target[key];
  }
  target[keys[keys.length - 1]] = value;
}

function rendererSupportsEmotionPresets(renderer) {
  return renderer
    && typeof renderer.getEmotionPreset === 'function'
    && typeof renderer.getEmotionPresets === 'function'
    && typeof renderer.setEmotionPreset === 'function'
    && typeof renderer.resetEmotionPreset === 'function';
}

function resolveStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage;
  try {
    return globalThis.window?.localStorage ?? null;
  } catch {
    return null;
  }
}

function parseStoredPresets(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredPresets(storage, presets) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(presets));
    return true;
  } catch {
    return false;
  }
}

export function installEmotionControls({
  documentRef = globalThis.document,
  getAvatar = () => globalThis.window?.avatarDemo ?? null,
  getRenderer = () => globalThis.window?.blinkDemo?.renderer ?? null,
  storage = undefined,
} = {}) {
  if (!documentRef) return null;
  const existing = documentRef.querySelector('#emotion-controls');
  if (existing) return existing;

  const controls = documentRef.querySelector('.controls');
  const stateOutput = documentRef.querySelector('#state-output');
  const stage = documentRef.querySelector('#stage');
  if (!controls) return null;
  const storageRef = resolveStorage(storage);

  const group = documentRef.createElement('div');
  group.id = 'emotion-controls';
  group.className = 'control-group';

  const heading = documentRef.createElement('h3');
  heading.textContent = 'Emotion preset editor';
  group.appendChild(heading);

  const intro = documentRef.createElement('p');
  intro.className = 'hint';
  intro.textContent = '表情ごとのeyeOpen（0=閉眼 / 1=通常開眼）/ mouth / head / gaze / 左右irisサイズ / 左右耳位置 / 尻尾位置 / 眉 / upper・lower lidをライブ調整できます。mouth.curveScaleは正方向でニコッ、負方向でムッ・への字寄りになります。sliderで大きく動かし、右側の数値欄で微調整してください。';
  group.appendChild(intro);

  const label = documentRef.createElement('label');
  label.textContent = 'emotion ';
  const select = documentRef.createElement('select');
  select.id = 'emotion-select';
  select.setAttribute('aria-label', 'emotion');
  for (const emotion of AVATAR_EMOTIONS) {
    const option = documentRef.createElement('option');
    option.value = emotion;
    option.textContent = EMOTION_LABELS[emotion] ?? emotion;
    select.appendChild(option);
  }
  label.appendChild(select);
  label.appendChild(documentRef.createElement('span'));
  group.appendChild(label);

  const presetRow = documentRef.createElement('div');
  presetRow.className = 'button-row';
  for (const emotion of AVATAR_EMOTIONS) {
    const button = documentRef.createElement('button');
    button.type = 'button';
    button.dataset.emotionPreset = emotion;
    button.textContent = emotion;
    button.addEventListener('click', () => {
      select.value = emotion;
      select.dispatchEvent(new Event('change'));
    });
    presetRow.appendChild(button);
  }
  group.appendChild(presetRow);

  const parameterRoot = documentRef.createElement('div');
  parameterRoot.id = 'emotion-parameter-editor';
  const fieldInputs = new Map();
  const oscillationEnabledInputs = new Map();

  for (const parameterGroup of PARAMETER_GROUPS) {
    const subheading = documentRef.createElement('h4');
    subheading.textContent = parameterGroup.title;
    parameterRoot.appendChild(subheading);

    if (parameterGroup.oscillationPart) {
      const enabledRow = documentRef.createElement('label');
      const enabledPath = `oscillation.${parameterGroup.oscillationPart}.enabled`;
      enabledRow.dataset.emotionParameter = enabledPath;
      const enabledName = documentRef.createElement('span');
      enabledName.textContent = 'enabled（有効）';
      enabledRow.appendChild(enabledName);
      const enabledCheckbox = documentRef.createElement('input');
      enabledCheckbox.type = 'checkbox';
      enabledCheckbox.setAttribute('aria-label', `${parameterGroup.title} oscillation enabled`);
      enabledRow.appendChild(enabledCheckbox);
      parameterRoot.appendChild(enabledRow);
      oscillationEnabledInputs.set(parameterGroup.oscillationPart, enabledCheckbox);
    }

    for (const field of parameterGroup.fields) {
      const row = documentRef.createElement('label');
      row.dataset.emotionParameter = field.path;

      const name = documentRef.createElement('span');
      name.textContent = field.label;
      row.appendChild(name);

      const range = documentRef.createElement('input');
      range.type = 'range';
      range.min = String(field.min);
      range.max = String(field.max);
      range.step = String(field.step);
      range.setAttribute('aria-label', `${field.label} slider`);
      row.appendChild(range);

      const number = documentRef.createElement('input');
      number.type = 'number';
      number.min = String(field.min);
      number.max = String(field.max);
      number.step = String(field.step);
      number.style.width = '78px';
      number.setAttribute('aria-label', `${field.label} value`);
      row.appendChild(number);

      fieldInputs.set(field.path, { range, number });
      parameterRoot.appendChild(row);
    }
  }
  group.appendChild(parameterRoot);

  const actionRow = documentRef.createElement('div');
  actionRow.className = 'button-row';

  const registerButton = documentRef.createElement('button');
  registerButton.type = 'button';
  registerButton.id = 'emotion-preset-register';
  registerButton.textContent = 'この表情を登録';
  actionRow.appendChild(registerButton);

  const resetButton = documentRef.createElement('button');
  resetButton.type = 'button';
  resetButton.id = 'emotion-preset-reset';
  resetButton.textContent = '既定値に戻す';
  actionRow.appendChild(resetButton);

  const outputSelectedButton = documentRef.createElement('button');
  outputSelectedButton.type = 'button';
  outputSelectedButton.id = 'emotion-preset-output-selected';
  outputSelectedButton.textContent = '選択表情JSON';
  actionRow.appendChild(outputSelectedButton);

  const outputAllButton = documentRef.createElement('button');
  outputAllButton.type = 'button';
  outputAllButton.id = 'emotion-preset-output-all';
  outputAllButton.textContent = '全表情JSON';
  actionRow.appendChild(outputAllButton);

  group.appendChild(actionRow);

  const status = documentRef.createElement('p');
  status.id = 'emotion-status';
  status.className = 'inline-status';
  status.setAttribute('role', 'status');
  group.appendChild(status);

  const outputLabel = documentRef.createElement('label');
  outputLabel.className = 'stacked';
  const outputTitle = documentRef.createElement('span');
  outputTitle.textContent = 'Preset JSON output';
  outputLabel.appendChild(outputTitle);
  const jsonOutput = documentRef.createElement('textarea');
  jsonOutput.id = 'emotion-preset-json-output';
  jsonOutput.readOnly = true;
  jsonOutput.spellcheck = false;
  jsonOutput.style.minHeight = '180px';
  jsonOutput.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  jsonOutput.style.fontSize = '12px';
  outputLabel.appendChild(jsonOutput);
  group.appendChild(outputLabel);

  const hint = documentRef.createElement('p');
  hint.className = 'hint';
  hint.textContent = '調整中の値は即previewへ反映されます。「この表情を登録」でbrowser storageへ保存します。JSON出力はsource presetへ転記できる形です。';
  group.appendChild(hint);

  if (stateOutput && typeof controls.insertBefore === 'function') controls.insertBefore(group, stateOutput);
  else controls.appendChild(group);

  let lastRenderer = getRenderer();
  let draftPresets = rendererSupportsEmotionPresets(lastRenderer)
    ? lastRenderer.getEmotionPresets()
    : {};
  let registeredPresets = clone(draftPresets);

  const setStatus = (message, kind = 'ok') => {
    status.textContent = message;
    status.dataset.kind = kind;
  };

  const writePresetToInputs = (presetValue) => {
    if (!presetValue) return;
    for (const [path, inputs] of fieldInputs) {
      const value = Number(readPath(presetValue, path));
      const normalized = Number.isFinite(value) ? value : 0;
      inputs.range.value = String(normalized);
      inputs.number.value = String(normalized);
    }
    for (const [part, checkbox] of oscillationEnabledInputs) {
      checkbox.checked = Boolean(readPath(presetValue, `oscillation.${part}.enabled`));
    }
  };

  const readPresetFromInputs = (fallback = {}) => {
    const next = clone(fallback);
    for (const [path, inputs] of fieldInputs) {
      const rawValue = inputs.number.value.trim();
      const number = rawValue === '' ? Number.NaN : Number(rawValue);
      writePath(next, path, Number.isFinite(number) ? number : readPath(fallback, path) ?? 0);
    }
    for (const [part, checkbox] of oscillationEnabledInputs) {
      writePath(next, `oscillation.${part}.enabled`, Boolean(checkbox.checked));
    }
    return next;
  };

  const renderSelectedJson = () => {
    jsonOutput.value = JSON.stringify({
      emotion: select.value,
      preset: draftPresets[select.value] ?? null,
    }, null, 2);
    return jsonOutput.value;
  };

  const renderAllJson = () => {
    jsonOutput.value = JSON.stringify(draftPresets, null, 2);
    return jsonOutput.value;
  };

  const applyPresetToRenderer = (emotion, presetValue) => {
    const renderer = getRenderer();
    if (!rendererSupportsEmotionPresets(renderer)) {
      throw new Error('Emotion preset renderer is not available');
    }
    const applied = renderer.setEmotionPreset(emotion, presetValue);
    draftPresets[emotion] = clone(applied);
    return applied;
  };

  const previewEmotion = (emotion = select.value) => {
    const avatar = getAvatar();
    if (!avatar || typeof avatar.setEmotion !== 'function') {
      throw new Error('Avatar runtime is not available');
    }
    const presetValue = draftPresets[emotion];
    if (presetValue) applyPresetToRenderer(emotion, presetValue);
    const state = avatar.setEmotion(emotion);
    select.value = state.emotion;
    syncStateOutput(documentRef, state);
    return state;
  };

  const applyDraftFromInputs = () => {
    const emotion = select.value;
    const fallback = draftPresets[emotion] ?? getRenderer()?.getEmotionPreset?.(emotion) ?? {};
    const applied = applyPresetToRenderer(emotion, readPresetFromInputs(fallback));
    writePresetToInputs(applied);
    previewEmotion(emotion);
    renderSelectedJson();
    setStatus(`調整中: ${emotion}（未登録の変更を含みます）`);
    return applied;
  };

  const persistRegisteredPresets = () => saveStoredPresets(storageRef, registeredPresets);

  const registerSelected = () => {
    const emotion = select.value;
    const applied = applyDraftFromInputs();
    registeredPresets[emotion] = clone(applied);
    const saved = persistRegisteredPresets();
    setStatus(saved
      ? `登録しました: ${emotion}（browser storageへ保存済み）`
      : `登録しました: ${emotion}（runtimeのみ。browser storageへ保存できませんでした）`,
    saved ? 'ok' : 'error');
    return clone(applied);
  };

  const resetSelected = () => {
    const renderer = getRenderer();
    if (!rendererSupportsEmotionPresets(renderer)) {
      throw new Error('Emotion preset renderer is not available');
    }
    const emotion = select.value;
    const reset = renderer.resetEmotionPreset(emotion);
    draftPresets[emotion] = clone(reset);
    registeredPresets[emotion] = clone(reset);
    persistRegisteredPresets();
    writePresetToInputs(reset);
    previewEmotion(emotion);
    renderSelectedJson();
    setStatus(`既定値に戻しました: ${emotion}`);
    return clone(reset);
  };

  const restoreStoredPresets = () => {
    const renderer = getRenderer();
    if (!rendererSupportsEmotionPresets(renderer)) return false;
    const stored = parseStoredPresets(storageRef);
    if (!stored) {
      draftPresets = renderer.getEmotionPresets();
      registeredPresets = clone(draftPresets);
      return false;
    }
    for (const emotion of AVATAR_EMOTIONS) {
      if (!stored[emotion]) continue;
      try {
        renderer.setEmotionPreset(emotion, stored[emotion]);
      } catch {
        // Ignore only the invalid saved emotion and keep its authored default.
      }
    }
    draftPresets = renderer.getEmotionPresets();
    registeredPresets = clone(draftPresets);
    return true;
  };

  const reapplyDraftsAfterRemount = () => {
    const renderer = getRenderer();
    if (!rendererSupportsEmotionPresets(renderer) || renderer === lastRenderer) return false;
    lastRenderer = renderer;
    for (const emotion of AVATAR_EMOTIONS) {
      const presetValue = draftPresets[emotion];
      if (presetValue) renderer.setEmotionPreset(emotion, presetValue);
    }
    const currentEmotion = getAvatar()?.getState?.().emotion;
    if (AVATAR_EMOTIONS.includes(currentEmotion)) select.value = currentEmotion;
    writePresetToInputs(draftPresets[select.value] ?? renderer.getEmotionPreset(select.value));
    previewEmotion(select.value);
    setStatus('runtime再読込後もemotion調整値を維持しました。');
    return true;
  };

  select.addEventListener('change', () => {
    try {
      const renderer = getRenderer();
      const emotion = select.value;
      if (rendererSupportsEmotionPresets(renderer) && !draftPresets[emotion]) {
        draftPresets[emotion] = renderer.getEmotionPreset(emotion);
      }
      writePresetToInputs(draftPresets[emotion]);
      previewEmotion(emotion);
      renderSelectedJson();
      setStatus(`適用: ${emotion}`);
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });

  for (const inputs of fieldInputs.values()) {
    inputs.range.addEventListener('input', () => {
      inputs.number.value = inputs.range.value;
      try {
        applyDraftFromInputs();
      } catch (error) {
        setStatus(error.message || String(error), 'error');
      }
    });
    inputs.number.addEventListener('input', () => {
      if (inputs.number.value.trim() === '') return;
      const number = Number(inputs.number.value);
      if (!Number.isFinite(number)) return;
      inputs.range.value = String(number);
      try {
        applyDraftFromInputs();
      } catch (error) {
        setStatus(error.message || String(error), 'error');
      }
    });
    inputs.number.addEventListener('change', () => {
      if (inputs.number.value.trim() !== '' && Number.isFinite(Number(inputs.number.value))) return;
      writePresetToInputs(draftPresets[select.value]);
    });
  }

  for (const checkbox of oscillationEnabledInputs.values()) {
    checkbox.addEventListener('change', () => {
      try {
        applyDraftFromInputs();
      } catch (error) {
        setStatus(error.message || String(error), 'error');
      }
    });
  }

  registerButton.addEventListener('click', () => {
    try {
      registerSelected();
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });

  resetButton.addEventListener('click', () => {
    try {
      resetSelected();
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  });

  outputSelectedButton.addEventListener('click', renderSelectedJson);
  outputAllButton.addEventListener('click', renderAllJson);

  if (rendererSupportsEmotionPresets(lastRenderer)) {
    const restored = restoreStoredPresets();
    const currentEmotion = getAvatar()?.getState?.().emotion;
    select.value = AVATAR_EMOTIONS.includes(currentEmotion) ? currentEmotion : 'neutral';
    writePresetToInputs(draftPresets[select.value]);
    try {
      previewEmotion(select.value);
      renderSelectedJson();
      setStatus(restored
        ? '保存済みemotion presetを読み込みました。'
        : `適用: ${select.value}`);
    } catch (error) {
      setStatus(error.message || String(error), 'error');
    }
  } else {
    setStatus('Emotion preset renderer is not available', 'error');
    for (const element of group.querySelectorAll('input, select, button')) element.disabled = true;
  }

  const runtimeObserver = stage && typeof MutationObserver === 'function'
    ? new MutationObserver(() => {
      queueMicrotask(() => {
        try {
          reapplyDraftsAfterRemount();
        } catch (error) {
          setStatus(error.message || String(error), 'error');
        }
      });
    })
    : null;
  runtimeObserver?.observe(stage, { childList: true });
  globalThis.window?.addEventListener?.('beforeunload', () => runtimeObserver?.disconnect(), { once: true });

  if (globalThis.window) {
    globalThis.window.emotionDemo = Object.freeze({
      emotions: AVATAR_EMOTIONS,
      setEmotion(emotion) {
        select.value = emotion;
        select.dispatchEvent(new Event('change'));
        return getAvatar()?.getState?.() ?? null;
      },
      getEmotion() {
        return getAvatar()?.getState?.().emotion ?? null;
      },
      getPreset(emotion = select.value) {
        return clone(draftPresets[emotion] ?? null);
      },
      getPresets() {
        return clone(draftPresets);
      },
      register() {
        return registerSelected();
      },
      reset() {
        return resetSelected();
      },
      exportSelected() {
        return renderSelectedJson();
      },
      exportAll() {
        return renderAllJson();
      },
    });
  }

  return group;
}

installEmotionControls();

function hasClass(element, className) {
  return String(element?.className ?? '').split(/\s+/).includes(className);
}

function controlGroups(container) {
  return Array.from(container?.children ?? []).filter((child) => hasClass(child, 'control-group'));
}

function findToggleButton(panel) {
  for (const child of Array.from(panel?.children ?? [])) {
    if (child?.dataset?.previewPanelToolbar !== 'true') continue;
    for (const nested of Array.from(child.children ?? [])) {
      if (nested?.dataset?.previewPanelToggle === 'true') return nested;
    }
  }
  return null;
}

function setButtonState(button, panel) {
  if (!button) return;
  const inPreview = panel?.parentNode?.id === 'preview-settings';
  button.textContent = inPreview ? '右側へ戻す' : 'プレビュー下へ';
  button.setAttribute('aria-label', inPreview
    ? 'このパネルを右側へ戻す'
    : 'このパネルをプレビュー下へ移動');
  button.setAttribute('aria-pressed', inPreview ? 'true' : 'false');
}

function ensurePreviewSettings(documentRef, stage) {
  let previewSettings = documentRef.querySelector('#preview-settings');
  if (previewSettings) return previewSettings;

  const stageContainer = stage?.parentNode ?? null;
  if (!stageContainer) return null;

  previewSettings = documentRef.createElement('section');
  previewSettings.id = 'preview-settings';
  previewSettings.className = 'preview-settings';
  previewSettings.setAttribute('aria-label', 'Preview settings');
  previewSettings.style.marginTop = '16px';
  previewSettings.style.background = '#fff';
  previewSettings.style.border = '1px solid #ddd';
  previewSettings.style.borderRadius = '16px';
  previewSettings.style.padding = '20px';

  const stageIndex = Array.from(stageContainer.children ?? []).indexOf(stage);
  const nextSibling = stageIndex >= 0
    ? stageContainer.children?.[stageIndex + 1] ?? null
    : null;
  if (nextSibling && typeof stageContainer.insertBefore === 'function') {
    stageContainer.insertBefore(previewSettings, nextSibling);
  } else {
    stageContainer.appendChild(previewSettings);
  }
  return previewSettings;
}

function restorePanelToSidebar(documentRef, panel, sidebar) {
  const order = Number(panel?.dataset?.previewPanelOrder);
  const laterPanel = controlGroups(sidebar)
    .filter((candidate) => Number(candidate?.dataset?.previewPanelOrder) > order)
    .sort((a, b) => Number(a.dataset.previewPanelOrder) - Number(b.dataset.previewPanelOrder))[0] ?? null;
  const stateOutput = documentRef.querySelector('#state-output');
  const fallback = stateOutput?.parentNode === sidebar ? stateOutput : null;
  sidebar.insertBefore(panel, laterPanel ?? fallback ?? null);

  const previewSettings = documentRef.querySelector('#preview-settings');
  if (previewSettings && controlGroups(previewSettings).length === 0) {
    previewSettings.parentNode?.removeChild?.(previewSettings);
  }
}

function addToggleButton(documentRef, panel, sidebar, stage) {
  let button = findToggleButton(panel);
  if (button) {
    setButtonState(button, panel);
    return button;
  }

  const toolbar = documentRef.createElement('div');
  toolbar.className = 'panel-location-row';
  toolbar.dataset.previewPanelToolbar = 'true';
  toolbar.style.display = 'flex';
  toolbar.style.justifyContent = 'flex-end';
  toolbar.style.marginBottom = '8px';

  button = documentRef.createElement('button');
  button.type = 'button';
  button.dataset.previewPanelToggle = 'true';
  toolbar.appendChild(button);

  const firstChild = panel.children?.[0] ?? null;
  if (firstChild && typeof panel.insertBefore === 'function') panel.insertBefore(toolbar, firstChild);
  else panel.appendChild(toolbar);

  button.addEventListener('click', () => {
    if (panel.parentNode?.id === 'preview-settings') {
      restorePanelToSidebar(documentRef, panel, sidebar);
    } else {
      const previewSettings = ensurePreviewSettings(documentRef, stage);
      previewSettings?.appendChild(panel);
    }
    setButtonState(button, panel);
  });
  setButtonState(button, panel);
  return button;
}

export function installPreviewPanelToggles(documentRef = globalThis.document) {
  if (!documentRef) return 0;

  const stage = documentRef.querySelector('#stage');
  const sidebar = documentRef.querySelector('.controls');
  if (!stage || !sidebar) return 0;

  const existingPreview = documentRef.querySelector('#preview-settings');
  const panels = [
    ...controlGroups(sidebar),
    ...controlGroups(existingPreview),
  ].filter((panel, index, all) => all.indexOf(panel) === index);

  let nextOrder = panels.reduce((maxOrder, panel) => {
    const value = Number(panel?.dataset?.previewPanelOrder);
    return Number.isFinite(value) ? Math.max(maxOrder, value + 1) : maxOrder;
  }, 0);

  for (const panel of panels) {
    const currentOrder = Number(panel?.dataset?.previewPanelOrder);
    if (!Number.isFinite(currentOrder)) {
      panel.dataset.previewPanelOrder = String(nextOrder);
      nextOrder += 1;
    }
    addToggleButton(documentRef, panel, sidebar, stage);
  }

  return panels.length;
}

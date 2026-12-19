import { installPreviewPanelToggles } from './preview-panel-layout.js';

const DEMO_RUNTIME_POLL_MS = 50;
const DEMO_RUNTIME_MAX_ATTEMPTS = 600;

function demoInitializationFailed() {
  const stage = document.querySelector('#stage');
  return stage?.textContent?.includes('AITuber demo initialization failed') ?? false;
}

async function waitForDemoRuntime() {
  for (let attempt = 0; attempt < DEMO_RUNTIME_MAX_ATTEMPTS; attempt += 1) {
    if (demoInitializationFailed()) return false;
    if (window.blinkDemo?.renderer) return true;
    await new Promise((resolve) => window.setTimeout(resolve, DEMO_RUNTIME_POLL_MS));
  }
  return false;
}

await import('./demo.js');

if (await waitForDemoRuntime()) {
  // Lip sync upgrades the default mouth from an image part to renderer-owned SVG,
  // which remounts the runtime once. Do this before controls that capture renderer
  // references so gaze/breathing/head-motion/lid/secondary-motion tuning bind to
  // the final runtime instance.
  await import('./lip-sync-controls.js');
  await import('./emotion-controls.js');
  await import('./lid-warp-controls.js');
  await import('./gaze-controls.js');
  await import('./breathing-controls.js');
  await import('./head-motion-controls.js');
  await import('./secondary-motion-controls.js');
  await import('./hair-warp-controls.js');
  await import('./accessory-warp-controls.js');
  await import('./motion-preview-controls.js');
  await import('./mcp-character-motion-controls.js');

  // The settings JSON exporter aggregates every `window.*Demo` handle above, so it
  // must load only after all of them have published their getters.
  await import('./demo-settings-export.js');

  // Install location toggles only after every `.controls`-based module has added
  // its panel. The preview container intentionally does not use the `.controls`
  // class, so future installers keep targeting the original right sidebar.
  installPreviewPanelToggles();
} else {
  window.__aituberDiag?.fail?.(
    'demo controls',
    'demo runtime did not become ready; lip sync, emotion, segment warp, gaze, breathing, head motion, secondary motion, hair warp, accessory warp, motion preview, MCP character motion, and settings export controls were not started',
  );
}

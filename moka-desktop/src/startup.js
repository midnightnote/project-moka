// Bounded startup/readiness for the overlay window (Electron objects injected => unit-testable with fakes).
// Never rejects and never waits forever: resolves exactly once with { ok:true, info } or { ok:false, code, detail }.
// Codes: ready_timeout | load_failed | renderer_crashed | window_closed | renderer_error.
// "ok" only means the renderer reported in; it is SOFT readiness (see summariseDisplay) and is NOT proof that
// anything is visible on a physical Windows screen.
export const STARTUP_TIMEOUT_MS = 20000;
export const STARTUP_CODES = Object.freeze(['ready_timeout', 'load_failed', 'renderer_crashed', 'window_closed', 'renderer_error']);

export function awaitStartup({ win, ipcMain, pageUrl, timeoutMs = STARTUP_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout, onLoaded } = {}) {
  return new Promise((resolve) => {
    const wc = win.webContents;
    let settled = false; let timer = null;
    // Success needs BOTH conditions, in either order: renderer ready IPC and a resolved loadURL (=> onLoaded ran once,
    // i.e. the window was shown). A ready that arrives before loadURL resolves must not skip onLoaded.
    let readyInfo = null; let loaded = false;
    const maybeDone = () => { if (!settled && loaded && readyInfo) settle({ ok: true, info: readyInfo }); };
    const offs = [];
    const settle = (result) => {
      if (settled) return;
      settled = true;
      if (timer != null) clearTimer(timer);
      for (const off of offs) { try { off(); } catch { /* */ } }
      resolve(result);
    };
    const fail = (code, detail) => settle({ ok: false, code, detail: String(detail ?? '').slice(0, 200) });

    const onReady = (e, info) => {
      if (e?.sender !== wc) return; // another webContents cannot satisfy readiness
      const clean = { assetsLoaded: info?.assetsLoaded === true, images: Number(info?.images) || 0, imagesLoaded: Number(info?.imagesLoaded) || 0, error: info?.error ? String(info.error).slice(0, 200) : undefined };
      if (clean.error) return fail('renderer_error', clean.error);
      readyInfo = clean; maybeDone();
    };
    ipcMain.on('moka:ready', onReady); offs.push(() => ipcMain.removeListener('moka:ready', onReady));
    const onFailLoad = (_e, code, desc, _url, isMainFrame) => { if (isMainFrame !== false) fail('load_failed', `${code} ${desc}`); };
    wc.on('did-fail-load', onFailLoad); offs.push(() => wc.removeListener('did-fail-load', onFailLoad));
    const onGone = (_e, details) => fail('renderer_crashed', details?.reason);
    wc.on('render-process-gone', onGone); offs.push(() => wc.removeListener('render-process-gone', onGone));
    const onClosed = () => fail('window_closed', 'window closed before the renderer was ready');
    win.on('closed', onClosed); offs.push(() => win.removeListener('closed', onClosed));
    timer = setTimer(() => fail('ready_timeout', `no renderer ready report within ${timeoutMs}ms`), timeoutMs);

    Promise.resolve().then(() => win.loadURL(pageUrl)).then(() => {
      if (settled) return;
      try { onLoaded?.(); } catch (e) { fail('load_failed', `onLoaded: ${e?.message ?? e}`); return; }
      loaded = true; maybeDone();
    }, (e) => fail('load_failed', e?.message ?? e));
  });
}

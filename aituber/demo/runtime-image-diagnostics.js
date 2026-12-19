const DEFAULT_TIMEOUT_MS = 5000;

function defaultDescribeImage(image) {
  return image?.parentElement?.dataset?.partId || image?.src || 'unknown';
}

function defaultSetTimeout(...args) {
  return globalThis.setTimeout(...args);
}

function defaultClearTimeout(...args) {
  return globalThis.clearTimeout(...args);
}

/**
 * Watches a fixed list of `<img>` elements to completion, keyed by element
 * identity rather than `src`/`partId`. HairWarp reuses the same source PNG
 * across many slice `<img>` elements, so a string key collapses every slice
 * that shares a source into a single settled entry and reports a false
 * timeout even though each element individually finished loading.
 *
 * The returned handle's `dispose()` cancels the timeout and detaches any
 * pending load/error listeners. Call it before starting a new watch so a
 * watcher from a previous runtime mount can never report against images that
 * already left the DOM.
 */
export function watchRuntimeImageLoad(images, {
  timeoutMs = DEFAULT_TIMEOUT_MS,
  setTimeoutRef = defaultSetTimeout,
  clearTimeoutRef = defaultClearTimeout,
  describeImage = defaultDescribeImage,
  onDecoded,
  onTimeout,
} = {}) {
  if (!Array.isArray(images) || images.length === 0) {
    return { dispose() {} };
  }

  const settled = new Map();
  let disposed = false;
  let timeoutHandle = null;
  const cleanups = [];

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (timeoutHandle != null) clearTimeoutRef(timeoutHandle);
    for (const cleanup of cleanups) cleanup();
    cleanups.length = 0;
  };

  const reportIfComplete = () => {
    if (disposed || settled.size !== images.length) return;
    const failures = [];
    for (const image of images) {
      const result = settled.get(image);
      if (!result.ok) failures.push(`${describeImage(image)}=${result.detail}`);
    }
    onDecoded?.({ total: images.length, failures });
    dispose();
  };

  for (const image of images) {
    const record = (ok, detail) => {
      if (disposed || settled.has(image)) return;
      settled.set(image, { ok, detail });
      reportIfComplete();
    };

    if (image.complete) {
      record(image.naturalWidth > 0, image.naturalWidth > 0
        ? `${image.naturalWidth}x${image.naturalHeight}`
        : 'complete with naturalWidth=0');
      continue;
    }

    const onLoad = () => record(true, `${image.naturalWidth}x${image.naturalHeight}`);
    const onError = () => record(false, 'load/error event');
    image.addEventListener('load', onLoad, { once: true });
    image.addEventListener('error', onError, { once: true });
    cleanups.push(() => {
      image.removeEventListener?.('load', onLoad);
      image.removeEventListener?.('error', onError);
    });
  }

  if (!disposed) {
    timeoutHandle = setTimeoutRef(() => {
      const pending = images.filter((image) => !settled.has(image)).map(describeImage);
      onTimeout?.({ settledCount: settled.size, total: images.length, pending });
      dispose();
    }, timeoutMs);
  }

  return { dispose };
}

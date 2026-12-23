// Waiting with an end: a phone on a weak line must never be stuck on one file.

/** What `promise` gives, or undefined when it takes longer than `ms`. */
export function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer));
}

/**
 * Fetch a file. Slow is fine; when nothing arrives for `stalled` ms the
 * download has died, and this rejects.
 * @param {URL|string} url
 * @param {{stalled?:number}} [opts]
 * @returns {Promise<ArrayBuffer>}
 */
export async function download(url, { stalled = 15_000 } = {}) {
  const line = new AbortController();
  let patience;
  const alive = () => {
    clearTimeout(patience);
    patience = setTimeout(() => line.abort(new Error('The download stopped')), stalled);
  };
  try {
    alive();
    const response = await fetch(url, { signal: line.signal });
    if (!response.ok) throw new Error(`${response.status} for ${String(url).split('/').at(-1)}`);
    const parts = [];
    for (const reader = response.body.getReader(); ; ) {
      alive();
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    return await new Blob(parts).arrayBuffer();
  } finally {
    clearTimeout(patience);
  }
}

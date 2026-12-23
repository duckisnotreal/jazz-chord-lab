// Load a classic (UMD) script once, e.g. vendor/tf.min.js.
import { download } from '../hear/download.js';

const loading = new Map();

/** Rejects when the file does not come, also when the line goes dead halfway. */
async function run(url) {
  const file = URL.createObjectURL(new Blob([await download(url)], { type: 'text/javascript' }));
  try {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = file;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`Could not run ${url}`));
      document.head.appendChild(s);
    });
  } finally {
    URL.revokeObjectURL(file);
  }
}

/**
 * @param {string|URL} url
 * @returns {Promise<void>}
 */
export function loadScript(url) {
  const key = String(url);
  if (!loading.has(key)) {
    const done = run(key);
    loading.set(key, done);
    done.catch(() => loading.delete(key)); // allow another try
  }
  return loading.get(key);
}

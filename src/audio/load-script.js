// Load a classic (UMD) script once, e.g. vendor/tf.min.js or vendor/Tone.js.

const loading = new Map();

/**
 * @param {string|URL} url
 * @returns {Promise<void>}
 */
export function loadScript(url) {
  const key = String(url);
  if (!loading.has(key)) {
    loading.set(
      key,
      new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = key;
        s.onload = () => resolve();
        s.onerror = () => {
          loading.delete(key);
          reject(new Error(`Could not load ${key}`));
        };
        document.head.appendChild(s);
      }),
    );
  }
  return loading.get(key);
}

// Noisy recordings are harder to hear: for the quick ear of Transcribe the noise goes first, the way it does in Clear sound.
const PATIENCE = 20_000; // ms without a sign of life: then the recording is listened to as it is

/**
 * @param {Float32Array} pcm mono
 * @param {number} rate
 * @param {{shouldStop?:() => boolean, onProgress?:(f:number) => void}} [opts] onProgress: only called when there is noise to take away
 * @returns {Promise<Float32Array|null>} null: hardly any noise in it, or it was stopped, or it did not work
 */
export function withoutRoomNoise(pcm, rate, { shouldStop = () => false, onProgress = () => {} } = {}) {
  return new Promise((resolve) => {
    let worker;
    let last = performance.now();
    const end = (clean) => {
      clearInterval(watch);
      worker?.terminate();
      resolve(clean);
    };
    const watch = setInterval(() => (shouldStop() || performance.now() - last > PATIENCE) && end(null), 200);
    try {
      worker = new Worker(new URL('./quiet-worker.js', import.meta.url), { type: 'module' });
      worker.onerror = () => end(null);
      worker.onmessage = ({ data }) => {
        last = performance.now();
        if (data.done) end(data.clean);
        else if (!shouldStop()) onProgress(data.progress);
      };
      const copy = pcm.slice(); // the page still needs its own
      worker.postMessage({ pcm: copy, rate }, [copy.buffer]);
    } catch {
      end(null);
    }
  });
}

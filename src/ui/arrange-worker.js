// Module worker: arrange + verify off the main thread, so long files keep the
// page responsive; also reads the chords while listening. The source PCM is sent
// once and kept for re-runs.
import { createSteps } from './arrange-steps.js';

const steps = createSteps();
let source = null; // {pcm, sr, tune}

self.onmessage = async ({ data }) => {
  const { type, id } = data;
  if (type === 'source') {
    source = { pcm: data.pcm, sr: data.sr, tune: data.tune };
    return;
  }
  const src = source; // a newer song may arrive while this one is worked on
  try {
    if (type === 'ready') self.postMessage({ id, result: await steps.ready(data.name) });
    else if (type === 'live') self.postMessage({ id, result: await steps.live(data) });
    else self.postMessage({ id, result: await steps.arrange(src, data, () => self.postMessage({ id, stage: 'check' })) });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message ?? err) });
  }
};
self.postMessage({ started: true });

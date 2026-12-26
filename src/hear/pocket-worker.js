// Module worker of the pocket ear: the piano model that runs on the processor
// of any phone. It keeps what it heard until the quick ear is ready too. When
// somebody sings, it takes the voice out of the recording first.
import { cleanNotes } from '../analysis/clean.js';
import { agreement } from './agree.js';
import { download, within } from './download.js';
import { chanceOf, lengthOf, ownStrikes, playedNotes } from './judge.js';
import { createPocketEar, toPocketRate } from './pocket.js';
import { loadModel, useProcessor, vendor } from './store.js';
import { createVoiceRemover } from './voice.js';

const SR = 22050; // of the sound the page sends
const JUDGE = 3; // version of judge.json: a browser may still keep an older one
const PATIENCE = 90_000; // ms for a file whose progress nobody tells

/** What `promise` gives; rejects when it takes too long. */
const inTime = (promise) => within(promise.then((value) => ({ value })), PATIENCE).then((x) => {
  if (!x) throw new Error('The pocket ear stopped loading');
  return x.value;
});

let engine; // Promise<TensorFlow.js>
function getEngine() {
  engine ??= (async () => {
    await inTime(import(vendor('tf.min.js')));
    const { tf } = globalThis;
    await inTime(useProcessor(tf));
    if (!(await inTime(tf.setBackend('wasm')))) throw new Error('This browser cannot run the pocket ear');
    await tf.ready();
    return tf;
  })();
  engine.catch(() => (engine = undefined)); // allow a retry
  return engine;
}

let model; // Promise<{ear, judge}>
function getModel(report) {
  model ??= (async () => {
    const [weights, judge, tf] = await Promise.all([
      loadModel('pocket-ear', report),
      download(vendor(`pocket-ear/judge.json?v=${JUDGE}`)).then((b) => JSON.parse(new TextDecoder().decode(b))),
      getEngine(),
    ]);
    return { ear: createPocketEar(tf, weights), judge };
  })();
  model.catch(() => (model = undefined)); // allow a retry
  return model;
}

/** Let the worker read its messages. */
const breathe = () => new Promise((resolve) => setTimeout(resolve));
let stopped = 0; // jobs up to this id are no longer wanted
let last = null; // {id, heard, tune}: only the newest recording is kept

const jobs = {
  async ready(_, post) {
    await getModel((f) => post({ loading: f }));
    return {};
  },
  async hear({ id, pcm, tune }, post) {
    last = null;
    const { ear } = await getModel((f) => post({ loading: f }));
    const heard = await ear.listen(toPocketRate(pcm, SR, tune), {
      onProgress: (f) => post({ progress: f }),
      shouldStop: async () => {
        await breathe();
        return id <= stopped;
      },
    });
    if (!heard) return { heard: null };
    last = { id, heard, tune };
    return { heard: id };
  },
  /** The recording without the singer. both: with the second network, which is cleaner and takes twice as long */
  async instruments({ id, pcm, both }, post) {
    const folders = ['voice-model', ...(both ? ['singer-model'] : [])];
    const loaded = folders.map(() => 0);
    const [tf, ...weights] = await Promise.all([getEngine(), ...folders.map((folder, i) => loadModel(folder, (f) => {
      loaded[i] = f;
      post({ loading: loaded.reduce((a, b) => a + b, 0) / loaded.length });
    }))]);
    const remover = createVoiceRemover(tf, ...weights);
    try {
      const left = await remover.instruments(pcm, {
        onProgress: (f) => post({ progress: f }),
        shouldStop: async () => {
          await breathe();
          return id <= stopped;
        },
      });
      return { pcm: left };
    } finally {
      remover.dispose(); // a phone needs its memory for the ears
    }
  },
  async notes({ heard: id, light }) {
    if (last?.id !== id) throw new Error('This recording is no longer known');
    const { judge } = await getModel(() => {});
    const { heard, tune } = last;
    const slower = light.map((x) => ({ ...x, start: x.start * tune, end: x.end * tune }));
    const notes = playedNotes(heard, slower, { chance: (facts) => chanceOf(judge.chance, facts), length: (facts) => lengthOf(judge.length, facts) });
    return {
      agrees: agreement(cleanNotes(slower), ownStrikes(heard)),
      notes: notes.map((x) => ({ ...x, start: x.start / tune, end: x.end / tune, rings: x.rings / tune })),
    };
  },
};

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  if (data.type === 'stop') {
    stopped = Math.max(stopped, data.id);
    return;
  }
  const post = (m) => self.postMessage({ id: data.id, engine: 'wasm', ...m });
  queue = queue.then(async () => {
    try {
      if (data.id <= stopped) return post({ done: { heard: null } });
      post({ done: await jobs[data.type](data, post) });
    } catch (err) {
      post({ error: String(err?.message ?? err) });
    }
  });
};

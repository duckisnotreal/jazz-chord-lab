// Module worker of the pocket ear: the piano model that runs on the processor
// of any phone. It keeps what it heard until the quick ear is ready too. When
// somebody sings, it takes the voice and the band out of the recording first.
import { cleanNotes } from '../analysis/clean.js';
import { strikesOf } from '../practice/by-ear.js';
import { agreement } from './agree.js';
import { notesOfBoth, weighedByBoth } from './both.js';
import { download, within } from './download.js';
import { chanceOf, lengthOf, ownStrikes, playedNotes, weighed, weighedLeft } from './judge.js';
import { createPocketEar, toPocketRate } from './pocket.js';
import { loadModel, useProcessor, vendor } from './store.js';
import { inTune, sungLine } from './tune-line.js';
import { networksFor, separate } from './voice.js';

const SR = 22050; // of the sound the page sends
const JUDGE = 6; // version of judge.json: a browser may still keep an older one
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
let rounds = []; // of a song with a singer, the newest two: {id, strikes, light, notes}, in the time of the ear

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
  /** The keys that are struck in a short stretch of sound, for somebody who practises. */
  async strikes({ pcm }) {
    const { ear } = await getModel(() => {});
    return { strikes: strikesOf(await ear.listen(toPocketRate(pcm, SR, 1))) };
  },
  /** What is left of a recording. @param {{way:keyof typeof WAYS}} job */
  async separate({ id, pcm, way }, post) {
    const parts = await separate(await getEngine(), pcm, networksFor(way, loadModel), {
      onProgress: (f) => post({ progress: f }),
      shouldStop: async () => {
        await breathe();
        return id <= stopped;
      },
    });
    return { pcm: parts?.left ?? null, line: parts?.voice ? sungLine(parts.voice) : null };
  },
  /** @param {{heard:number, light:object[], left:boolean, noisy:boolean}} job left: a singer was taken out of this recording; noisy: see hearInPocket */
  async notes({ heard: id, light, left, noisy }) {
    if (last?.id !== id) throw new Error('This recording is no longer known');
    const { judge } = await getModel(() => {});
    const { heard, tune } = last;
    const slower = light.map((x) => ({ ...x, start: x.start * tune, end: x.end * tune }));
    const chance = (facts) => chanceOf(noisy && !left ? judge.noisy : judge.chance, facts);
    const strikes = left ? weighedLeft(heard, slower, judge) : weighed(heard, slower, chance);
    const notes = playedNotes(heard, slower, { chance, length: (facts) => lengthOf(judge.length, facts) }, strikes);
    if (left) rounds = [...rounds.filter((x) => x.id !== id).slice(-1), { id, strikes, light: slower, notes }];
    return {
      agrees: agreement(cleanNotes(slower), ownStrikes(heard)),
      notes: notes.map((x) => ({ ...x, start: x.start / tune, end: x.end / tune, rings: x.rings / tune })),
      strikes: strikes.map((x) => ({ midi: x.midi, start: x.start / tune, sure: x.sure })),
    };
  },
  /**
   * What both rounds of a song with a singer decide together, see both.js, or the first one alone. The last one is the newest recording.
   * @param {{first:number, again:number|null, line:import('./tune-line.js').SungLine|null}} job
   */
  async both({ first, again, line }) {
    const [one, two] = [first, again].map((id) => rounds.find((x) => x.id === id));
    if (!one || last?.id !== (again ?? first)) throw new Error('These recordings are no longer known');
    const { judge } = await getModel(() => {});
    const { heard, tune } = last;
    const strikes = weighedByBoth([one, two], line && inTune(line, tune), judge);
    const found = playedNotes(heard, (two ?? one).light, { length: (facts) => lengthOf(judge.length, facts) }, strikes);
    const notes = notesOfBoth(found, one.notes);
    return { notes: notes.map((x) => ({ ...x, start: x.start / tune, end: x.end / tune, rings: x.rings / tune })) };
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

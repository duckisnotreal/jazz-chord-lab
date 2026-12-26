import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK } from '../src/audio/concert.js';
import { createSheetPlayer } from '../src/audio/sheet-player.js';

globalThis.navigator ??= {}; // Node has one from version 21 on
const SR = 22050;
let began = 0;

/** A number that changes over time, as the browser works it out. */
class Param {
  constructor(value) {
    this.value = value;
  }
  set value(v) {
    this.first = v;
    this.events = [];
  }
  get value() {
    return this.first;
  }
  add(event) {
    this.events = [...this.events, event].sort((a, b) => a.t - b.t);
  }
  setValueAtTime(to, t) {
    this.add({ to, t, slow: 0 });
  }
  setTargetAtTime(to, t, slow) {
    this.add({ to, t, slow });
  }
  linearRampToValueAtTime(to, t) {
    this.add({ to, t, slow: 0 });
  }
  cancelScheduledValues(t) {
    this.events = this.events.filter((e) => e.t < t);
  }
  at(t) {
    let v = this.first;
    this.events.forEach((e, i) => {
      if (e.t > t) return;
      const until = Math.min(t, this.events[i + 1]?.t ?? Infinity);
      v = e.slow ? e.to + (v - e.to) * Math.exp((e.t - until) / e.slow) : e.to;
    });
    return v;
  }
}

let clock; // the audio context of the test
/**
 * A browser without any sound, but with a clock. Its worker answers each request for a block after a moment; the block says
 * which key was struck: the notes of a song in these tests are all the same key. firstMs: for the first block of each performance;
 * playMs: how long an audio element takes to start or to go somewhere; cannot: it does not know this kind of file; mute: it
 * plays it without a sound.
 */
function browser(t, { fetchMs = 20, readyMs = 10, blockMs = 20, firstMs = blockMs, dead = () => false, playMs = 150, cannot = false, mute = false } = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: (began += 1e6) });
  // In Node 20 a mocked interval goes on when it is cleared in its own call; in a browser it does not.
  const { setInterval: every, clearInterval: stop } = globalThis;
  const cleared = new Set();
  globalThis.setInterval = (what, ms) => {
    const id = every(() => cleared.has(id) || what(), ms);
    return id;
  };
  globalThis.clearInterval = (id) => {
    cleared.add(id);
    stop(id);
  };
  t.after(() => {
    Object.assign(globalThis, { setInterval: every, clearInterval: stop });
    mock.timers.reset();
  });
  const log = { workers: [], asked: [], fetched: [], sources: [], elements: [] };
  const node = (more = {}) => ({ connect(to) { this.to = to; return to; }, disconnect() { this.to = null; }, ...more });
  const later = (ms, what) => new Promise((resolve) => setTimeout(() => resolve(what), ms));
  const buffer = (channels, length, sampleRate) => {
    const sides = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, sampleRate, numberOfChannels: channels, duration: length / sampleRate, getChannelData: (c) => sides[c], copyToChannel: (x, c) => sides[c].set(x) };
  };
  const set = {
    Worker: class {
      constructor() {
        log.workers.push(this);
        this.number = log.workers.length;
        this.keys = new Map();
        this.begun = new Set();
        setTimeout(() => this.onmessage?.({ data: { ready: true } }), readyMs);
      }
      postMessage(message) {
        log.asked.push(message);
        if (message.do === 'open') this.keys.set(message.id, message.strikes[0]?.midi ?? 0);
        if (message.do === 'close') this.keys.delete(message.id);
        if (message.do !== 'more' || !this.keys.has(message.id) || dead(this)) return;
        const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
        left[0] = this.keys.get(message.id);
        this.free = Math.max(this.free ?? 0, Date.now()) + (this.begun.has(message.id) ? blockMs : firstMs); // one after the other
        this.begun.add(message.id);
        setTimeout(() => this.over || this.onmessage({ data: { id: message.id, left, right } }), this.free - Date.now());
      }
      terminate() {
        this.over = true;
      }
    },
    fetch: async (url) => {
      log.fetched.push(String(url).split('/piano/')[1]);
      return { ok: true, arrayBuffer: () => later(fetchMs, new ArrayBuffer(8)) };
    },
    OfflineAudioContext: class {
      async decodeAudioData() {
        const sound = buffer(2, 32000 * 12, 32000);
        sound.getChannelData(0).fill(0.5);
        return sound;
      }
    },
    Audio: class {
      constructor() {
        log.elements.push(this);
        Object.assign(this, { paused: true, readyState: 0, from: 0, since: 0, speed: 1 });
      }
      get currentTime() {
        return this.from + (this.paused ? 0 : (this.speed * Math.max(0, Date.now() - this.since)) / 1000);
      }
      set currentTime(t) {
        Object.assign(this, { from: t, since: Date.now() + playMs });
      }
      get playbackRate() {
        return this.speed;
      }
      set playbackRate(speed) {
        if (Date.now() > this.since) Object.assign(this, { from: this.currentTime, since: Date.now() });
        this.speed = speed;
      }
      async play() {
        if (cannot) throw new Error('NotSupportedError');
        Object.assign(this, { paused: false, readyState: 4, since: Date.now() + playMs });
      }
      pause() {
        Object.assign(this, { from: this.currentTime, paused: true });
      }
    },
    AudioContext: class {
      constructor() {
        clock = this;
        this.zero = Date.now();
        this.sampleRate = 44100;
        this.state = 'running';
        this.destination = node();
      }
      get currentTime() {
        return (Date.now() - this.zero) / 1000;
      }
      createGain() {
        return node({ gain: new Param(1), louder: true });
      }
      createDynamicsCompressor() {
        return node(Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map((x) => [x, new Param(0)])));
      }
      createAnalyser() {
        return node({ fftSize: 2048, getFloatTimeDomainData: (wave) => wave.fill(mute ? 0 : 0.1) });
      }
      createBiquadFilter() {
        return node(Object.fromEntries(['frequency', 'gain', 'Q'].map((x) => [x, new Param(0)])));
      }
      createBuffer(channels, length, rate) {
        return buffer(channels, length, rate);
      }
      createMediaElementSource(element) {
        const source = node({ element, at: 0, until: Infinity });
        log.sources.push(source);
        return source;
      }
      createBufferSource() {
        const source = node({
          start(at, offset = 0) { Object.assign(this, { at, offset, until: at + this.buffer.duration - offset }); },
          stop(at) { this.until = Math.min(at, this.until); },
        });
        log.sources.push(source);
        return source;
      }
    },
  };
  const before = Object.fromEntries(Object.keys(set).map((name) => [name, globalThis[name]]));
  Object.assign(globalThis, set);
  t.after(() => {
    Object.assign(globalThis, before);
    clock.state = 'closed'; // the next test gets a new one
  });

  /** What is heard now: 'recording' or the key of the piano. */
  const heard = () => {
    const out = {};
    for (const source of log.sources) {
      const now = source.to && (Date.now() - clock.zero) / 1000;
      if (!(source.at <= now && now < source.until) || source.element?.paused) continue;
      let loud = 1;
      let at = source;
      while ((at = at.to)) if (at.louder) loud *= at.gain.at(now);
      const name = source.element ? 'file' : source.buffer.numberOfChannels === 1 ? 'recording' : source.buffer.getChannelData(0)[0];
      if (loud > 0.05) out[name] = Math.max(out[name] ?? 0, loud);
    }
    return Object.keys(out).join(' and ');
  };
  /** Let time go by; what was heard on the way, each once. */
  const wait = async (ms) => {
    const all = [];
    for (let i = 0; i < ms; i += 10) {
      mock.timers.tick(10);
      for (let k = 0; k < 6; k++) await new Promise(setImmediate);
      const now = heard();
      if (all.at(-1) !== now) all.push(now);
    }
    return all;
  };
  return { log, heard, wait };
}

/** A player with 20 s of recording; the sheet strikes only C4 (60), the heard performance only C5 (72). */
function song(seconds = 20, notes = 18) {
  const states = { on: false, waits: false, time: 0 };
  const player = createSheetPlayer({ onTime: (t) => (states.time = t), onState: (on) => (states.on = on), onWait: (on) => (states.waits = on) });
  const line = (midi, long) => Array.from({ length: notes }, (_, i) => ({ start: i, end: i + long, until: i + long, midi, amp: 0.5 }));
  const pcm = new Float32Array(seconds * SR).fill(0.1);
  player.load({ notes: line(60, 0.5), feet: [], length: notes }, { notes: line(72, 0.9) }, { pcm, sr: SR });
  return { player, states, line, pcm };
}

test('player: the sheet, what was heard and the recording, one after the other without a hole', async (t) => {
  const { log, heard, wait } = browser(t);
  const { player, states } = song();
  assert.equal(heard(), '');
  player.play();
  await wait(400);
  assert.equal(heard(), '60');
  assert.ok(states.on && !states.waits);
  player.listenTo('played');
  assert.deepEqual((await wait(1000)).filter((x) => !x), [], 'something is heard all the time');
  assert.equal(heard(), '72');
  player.listenTo('recording');
  await wait(200);
  assert.equal(heard(), 'recording');
  player.listenTo('played');
  assert.deepEqual((await wait(200)).at(-1), '72', 'the piano went on under it');
  assert.equal(log.asked.filter((m) => m.do === 'open').length, 2, 'so it had not to begin again');
  const at = player.time;
  assert.ok(at > 1.5 && at < 2, `${at}`);
  player.pause();
  await wait(300);
  assert.equal(heard(), '');
  assert.equal(states.on, false);
  assert.ok(Math.abs(player.time - at) < 0.02);
  assert.equal(log.workers.length, 1);
});

test('player: a sheet in another key: what was heard comes along, the recording stays, and the piano is compared with it in its own key', async (t) => {
  const { log, heard, wait } = browser(t);
  const { player, line, pcm } = song();
  const src = { pcm, sr: SR, tune: 1.01 };
  const own = line(72, 0.9);
  const sheet = (midi) => ({ notes: line(midi, 0.5), feet: [], length: 18 });
  player.load(sheet(60), { notes: own, moved: own }, src);
  player.listenTo('played');
  player.play();
  await wait(600);
  assert.equal(heard(), '72');
  const compared = () => log.asked.filter((m) => m.do === 'compare').flatMap((m) => m.strikes.map((x) => x.midi));
  const before = compared().length;
  assert.ok(before > 0);
  const at = player.time;
  player.load(sheet(62), { notes: own, moved: line(74, 0.9) }, src);
  await wait(1000);
  assert.equal(heard(), '74');
  assert.ok(player.time > at, 'it goes on where it was');
  player.listenTo('sheet');
  await wait(1000);
  assert.equal(heard(), '62');
  player.listenTo('recording');
  await wait(300);
  assert.equal(heard(), 'recording');
  assert.equal(compared().length, before, 'not compared again');
  assert.deepEqual([...new Set(compared())], [72]);
  player.load(sheet(60), { notes: own, moved: own }, src);
  player.listenTo('played');
  await wait(1000);
  assert.equal(heard(), '72', 'and back');
});

test('player: at the end of a recording that goes on after the last note there is nothing to wait for', async (t) => {
  const { log, wait } = browser(t);
  const { player, states } = song(40, 5);
  player.seek(30);
  player.play();
  await wait(1500);
  assert.ok(player.playing && states.time > 31, `${states.time}`);
  await wait(10500);
  assert.equal(states.on, false, 'and it ends');
  assert.equal(log.asked.filter((m) => m.do === 'open').length, 1, 'a piano that has played everything is not replaced');
});

test('player: on a slow device the sound that was there goes on until the other can be heard', async (t) => {
  const { heard, wait } = browser(t, { firstMs: 1200, blockMs: 100 });
  const { player, states } = song();
  player.play();
  await wait(2500);
  assert.equal(heard(), '60');
  player.listenTo('played');
  await wait(300);
  assert.equal(states.waits, true);
  assert.deepEqual((await wait(4000)).filter((x) => !x), [], 'never silent');
  assert.equal(heard(), '72');
  assert.equal(states.waits, false);
  player.listenTo('recording');
  await wait(200);
  player.listenTo('sheet');
  assert.deepEqual((await wait(4000)).filter((x) => !x), [], 'nor from the recording to the piano');
  assert.equal(heard(), '60');
});

test('player: a recording of a string that is on its way is fetched again when it is needed for longer', async (t) => {
  const { log, wait } = browser(t, { fetchMs: 600 });
  const { player, line, pcm } = song();
  player.load({ notes: line(60, 0.2), feet: [], length: 18 }, { notes: line(60, 0.9) }, { pcm: pcm.slice(), sr: SR });
  await wait(100);
  player.listenTo('played');
  player.play();
  await wait(1500);
  const file = (x) => x.endsWith('C4.mp3');
  assert.equal(log.fetched.filter(file).length, 2);
  const [short, long] = log.asked.filter((m) => m.do === 'sound' && file(m.file)).map((m) => m.left.length);
  assert.ok(long > 1.25 * short, `${short} ${long}`);
  assert.ok(player.playing, 'it began as soon as that was here');
});

test('player: a worker that is on its way is waited for; one that says nothing any more is replaced', async (t) => {
  const { log, heard, wait } = browser(t, { readyMs: 6000, dead: (worker) => worker.number === 1 && log.asked.filter((m) => m.do === 'more').length > 3 });
  const { player } = song();
  player.play();
  await wait(5900);
  assert.equal(log.workers.length, 1);
  await wait(700);
  assert.equal(heard(), '60');
  await wait(4500);
  assert.equal(log.workers.length, 2, 'silent for three seconds');
  await wait(6500);
  assert.equal(heard(), '60', 'the new one goes on');
  assert.equal(log.workers.length, 2);
});

test('player: the recording starts at once and goes on until the piano is there', async (t) => {
  const { heard, wait } = browser(t, { fetchMs: 2000 });
  const { player, states } = song();
  player.listenTo('recording');
  player.play();
  await wait(200);
  assert.equal(heard(), 'recording');
  assert.equal(states.waits, false);
  player.seek(8);
  await wait(200);
  assert.equal(heard(), 'recording');
  player.listenTo('sheet');
  await wait(300);
  assert.equal(heard(), 'recording', 'better than nothing');
  assert.equal(states.waits, true);
  assert.deepEqual((await wait(3000)).filter((x) => !x), []);
  assert.equal(heard(), '60');
  assert.equal(states.waits, false);
});

test('player: chosen and changed again before it is there, the last word counts', async (t) => {
  const { heard, wait } = browser(t, { fetchMs: 400 });
  const { player } = song();
  player.listenTo('played');
  player.play();
  await wait(50);
  player.listenTo('sheet');
  await wait(1500);
  assert.equal(heard(), '60');
  player.listenTo('played');
  await wait(20);
  player.listenTo('sheet');
  assert.deepEqual(await wait(1500), ['60'], 'the sheet simply goes on');
});

test('player: an arrow key that is held does not start the piano again and again', async (t) => {
  const { log, heard, wait } = browser(t);
  const { player } = song();
  player.play();
  await wait(400);
  const before = log.asked.filter((m) => m.do === 'open').length;
  for (let i = 0; i < 40; i++) {
    player.seek(2 + i / 10);
    await wait(30);
  }
  await wait(500);
  assert.equal(log.asked.filter((m) => m.do === 'open').length - before, 2, 'at the first press and when it is let go');
  assert.equal(heard(), '60');
  assert.ok(Math.abs(player.time - 6.2) < 0.2, `${player.time}`);
});

test('player: Pause right after a change stops both pianos', async (t) => {
  const { heard, wait } = browser(t);
  const { player } = song();
  player.play();
  await wait(400);
  player.listenTo('played');
  await wait(100);
  player.pause();
  await wait(60);
  assert.equal(heard(), '');
  assert.deepEqual(await wait(600), ['']);
});

test('player: Recording is the uploaded file itself as soon as that is in time, and what the page kept until then', async (t) => {
  const { log, heard, wait } = browser(t);
  const { player, line } = song();
  player.load({ notes: line(60, 0.5), feet: [], length: 18 }, { notes: line(72, 0.9) }, { pcm: new Float32Array(20 * SR).fill(0.1), sr: SR }, new Blob(['music']));
  player.listenTo('recording');
  player.play();
  await wait(100);
  assert.equal(heard(), 'recording');
  assert.deepEqual((await wait(3000)).filter((x) => !x), []);
  assert.equal(heard(), 'file');
  const [element] = log.elements;
  assert.ok(Math.abs(element.currentTime - player.time) < 0.03, `${element.currentTime} ${player.time}`);
  assert.equal(element.playbackRate, 1);
  player.seek(9);
  await wait(200);
  assert.deepEqual((await wait(3000)).filter((x) => !x), []);
  assert.equal(heard(), 'file');
  assert.ok(Math.abs(element.currentTime - player.time) < 0.03);
  player.listenTo('sheet');
  await wait(800);
  assert.equal(heard(), '60');
  assert.ok(element.paused, 'nobody listens to it');
  player.listenTo('recording');
  await wait(1500);
  assert.equal(heard(), 'file');
  player.pause();
  await wait(400);
  assert.equal(heard(), '');
  assert.ok(element.paused);
  assert.equal(log.elements.length, 1);
});

for (const [what, how] of [['cannot play', { cannot: true }], ['plays without a sound', { mute: true }]]) test(`player: a file that the browser ${what} is heard as the page kept it`, async (t) => {
  const { heard, wait } = browser(t, how);
  const { player, line } = song();
  player.load({ notes: line(60, 0.5), feet: [], length: 18 }, { notes: line(72, 0.9) }, { pcm: new Float32Array(20 * SR).fill(0.1), sr: SR }, new Blob(['music']));
  player.listenTo('recording');
  player.play();
  await wait(200);
  assert.deepEqual(await wait(2500), ['recording']);
});

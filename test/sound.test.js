import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setRecording, wakeSound } from '../src/audio/sound.js';

/** A context as a phone has them: `starts` = whether resume() really starts it. */
function phone({ starts = true } = {}) {
  const made = [];
  class AudioContext {
    constructor() {
      this.state = 'suspended';
      this.born = Date.now();
      this.destination = {};
      this.resumed = 0;
      made.push(this);
    }
    get currentTime() { return this.state === 'running' ? (Date.now() - this.born) / 1000 + 0.001 : 0; }
    resume() { this.resumed++; if (env.starts) this.state = 'running'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createBuffer() { return {}; }
    createBufferSource() { return { connect() {}, start() {} }; }
  }
  const env = { starts, AudioContext, nav: { audioSession: { type: 'auto' } }, made };
  return env;
}
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('sound: silent mode, interruptions, a stuck context and the microphone', async () => {
  const env = phone();
  const ctx = wakeSound(env);
  assert.equal(env.nav.audioSession.type, 'playback', 'plays in silent mode');
  assert.equal(ctx.resumed, 1, 'started inside the tap');
  await later(20);
  assert.equal(wakeSound(env), ctx, 'one context for the page');
  assert.equal(ctx.resumed, 1);

  ctx.state = 'interrupted'; // another app took the sound
  wakeSound(env);
  assert.equal(ctx.resumed, 2, 'woken again after an interruption');

  ctx.state = 'interrupted';
  env.starts = false; // this one never comes back
  wakeSound(env);
  await later(1100);
  env.starts = true;
  const next = wakeSound(env);
  assert.notEqual(next, ctx, 'the next tap gets a new context');
  assert.equal(next.state, 'running');

  setRecording(true, env.nav);
  wakeSound(env);
  assert.equal(env.nav.audioSession.type, 'play-and-record', 'playing does not cut off the microphone');
  setRecording(false, env.nav);
  wakeSound(env);
  assert.equal(env.nav.audioSession.type, 'playback');
  assert.ok(wakeSound({ ...env, nav: {} }), 'browsers without the setting');
});

// The heavy part of Clear sound, next to the page. First the noise goes, and the network gets to hear what is left; then, with what the
// network says, the parts are made.
import { forNetwork, partsOf, withoutNoise } from './parts.js';

let rate = 0;
let clean = null;
let all = null;

const say = (type, data, move = []) => postMessage({ type, data }, move);
const progress = (f) => say('progress', f);
const buffers = (...lists) => lists.flat().filter(Boolean).map((x) => x.buffer);

/** The recording as it was, in half the memory. */
function keep(channels) {
  const peak = channels.reduce((top, c) => c.reduce((m, v) => Math.max(m, Math.abs(v)), top), 1e-6);
  const whole = channels.map((c) => Int16Array.from(c, (v) => Math.round((v / peak) * 32767)));
  return { rate, length: channels[0].length, whole, unit: peak / 32767 };
}

onmessage = ({ data }) => {
  if (data.channels) {
    rate = data.rate;
    const was = keep(data.channels);
    clean = withoutNoise(data.channels, rate, progress);
    all = forNetwork(clean.channels, rate);
    say('done', { was, all }, buffers(was.whole));
  } else {
    const parts = partsOf(clean, rate, data.left && { all, left: data.left }, progress);
    clean = all = null;
    say('done', parts, buffers(parts.whole, parts.voice));
  }
};

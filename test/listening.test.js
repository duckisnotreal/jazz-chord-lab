import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createListening, heightOf, loudness } from '../src/ui/listening.js';

test('loudness: one number for each line, the loudest is 1, silence is 0', () => {
  const pcm = new Float32Array(4000);
  pcm.fill(0.5, 1000, 2000);
  pcm.fill(0.05, 2000, 3000);
  const [a, b, c, d] = loudness(pcm, 4);
  assert.equal(a, 0);
  assert.equal(b, 1);
  assert.ok(c > 0.1 && c < 0.4, 'soft places are seen, and are lower');
  assert.equal(d, 0);
  assert.ok(loudness(new Float32Array(100), 10).every((x) => x === 0), 'a silent recording');
});

test('heightOf: low notes low, and nothing leaves the picture', () => {
  assert.ok(heightOf(40) < heightOf(60) && heightOf(60) < heightOf(84));
  assert.deepEqual([heightOf(10), heightOf(120)], [0, 1]);
});

/** A canvas that keeps the rectangles of its last picture, and pictures that are made on demand. */
function stage(calm = false) {
  const drawn = [];
  let next = null;
  let time = 0;
  const pen = { setTransform() {}, clearRect: () => (drawn.length = 0), fillRect: (x, y, w, h) => drawn.push({ x, y, w, h, colour: pen.fillStyle }) };
  const canvas = { clientWidth: 300, clientHeight: 100, width: 0, height: 0, hidden: true, getContext: () => pen };
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.document ??= { documentElement: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => name });
  globalThis.requestAnimationFrame = (f) => ((next = f), 1);
  globalThis.cancelAnimationFrame = () => (next = null);
  const picture = (n = 1) => {
    for (let i = 0; i < n && next; i++) {
      time += 16;
      const f = next;
      next = null;
      f();
    }
    return Boolean(next);
  };
  return { canvas, drawn, picture, view: createListening(canvas, { calm: () => calm, clock: () => time }) };
}

test('createListening: a note is seen when the needle has passed it, and it rests when there is nothing new', () => {
  const { canvas, drawn, picture, view } = stage();
  const notes = () => drawn.filter((x) => x.colour === '--rh' || x.colour === '--lh');
  view.begin(new Float32Array(10 * 100).fill(0.3), 100);
  assert.equal(canvas.hidden, false);
  picture();
  assert.ok(drawn.length >= 100, 'the sound');
  assert.equal(notes().length, 0);
  view.add([{ midi: 72, start: 1, end: 2 }, { midi: 40, start: 8, end: 9 }]);
  view.add([{ midi: 72, start: 1.5, end: 3 }]);
  assert.equal(view.notes, 2, 'the same note once more, and longer');
  view.to(0.5);
  assert.ok(picture(2), 'it is on its way');
  assert.equal(picture(400), false, 'and comes to rest');
  assert.deepEqual(notes().map((x) => [x.colour, Math.round(x.x), Math.round(x.w)]), [['--rh', 30, 60]], 'the second one is not reached yet');
  view.to(1);
  picture(400);
  assert.deepEqual(notes().map((x) => x.colour), ['--rh', '--lh']);
  assert.ok(notes()[0].y < notes()[1].y, 'high notes are high');
  view.to(0.02); // a second ear listens once more: what is known stays
  picture(400);
  assert.deepEqual(notes().map((x) => x.colour), ['--rh', '--lh']);
  view.add([{ midi: 72, start: 3, end: 4 }]);
  assert.equal(view.notes, 3, 'struck again when it ends');
  view.begin(new Float32Array(1000).fill(0.3), 100); // the singer was taken out
  assert.equal(view.notes, 0);
  view.end();
  assert.equal(canvas.hidden, true);
  assert.equal(picture(), false);
});

test('createListening: calm, it jumps and does not glide', () => {
  const { picture, view } = stage(true);
  view.begin(new Float32Array(1000).fill(0.3), 100);
  view.add([{ midi: 60, start: 1, end: 2 }]);
  view.to(0.5);
  assert.equal(picture(1), false, 'one picture is enough');
});

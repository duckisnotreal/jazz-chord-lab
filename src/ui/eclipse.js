// What the switch between light and dark does to the page: a small eclipse of the sun (browser). While the moon moves in front
// of the sun the page falls into twilight, and when it is covered, sparks fly off its rim in a spiral; when the sun comes back,
// they return to it. One canvas over the page, there only while something moves.
const TWILIGHT = '38 38 78';
const DAWN = '255 168 92';
const SPARKS = 0.42; // per px of the diagonal of the window
const MOST = 620;
const OUT = 1700; // ms that the sparks need to fly away
const BACK = 1150; // ms that they need to return
const DARK = ['#fff0c4', '#ffc566', '#ff8a5a', '#ee4f74', '#c94fa8', '#8d76ff']; // how they cool down, on black
const LIGHT = ['#7a5cf0', '#c92f62', '#e2572b', '#e08a00']; // and glow again, on white

/** How much of the sun is covered, 0 to 1. @param {number} at where the moon is: 0 beside the sun, 1 in front of it */
export function cover(at) {
  const x = Math.max(0, Math.min(1, (at - 0.12) / 0.88));
  return x * x * (3 - 2 * x);
}

/** Where a spark is. @param {{angle:number, far:number, twist:number}} spark @param {number} way 0 at the rim, 1 at the end @param {number} rim px */
export function place({ angle, far, twist }, way, rim) {
  const out = 1 - (1 - way) ** 2.3;
  const r = rim + far * out;
  const a = angle + twist * out;
  return [Math.cos(a) * r, Math.sin(a) * r];
}

const some = (from, to) => from + Math.random() * (to - from);

/** @returns {{shade:(sun:{x:number, y:number, r:number}, box:DOMRect, cover:number, mix:number, dark:boolean) => void, sparks:(sun:{x:number, y:number, r:number}, out:boolean) => void, end:() => void, el:HTMLCanvasElement}} */
export function createEclipse() {
  const el = document.createElement('canvas');
  el.className = 'eclipse';
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  const fine = Math.min(1.5, devicePixelRatio || 1);
  const [w, h] = [innerWidth, innerHeight];
  [el.width, el.height] = [Math.round(w * fine), Math.round(h * fine)];
  const pen = el.getContext('2d');
  pen.scale(fine, fine);
  pen.lineCap = 'round';
  let light = null; // what lies over the page
  let flight = null;
  let frame = 0;

  const draw = (now) => {
    frame = 0;
    pen.clearRect(0, 0, w, h);
    if (light) {
      const { sun, box, covered, mix, dark } = light;
      const full = Math.hypot(w, h);
      const glow = pen.createRadialGradient(sun.x, sun.y, sun.r, sun.x, sun.y, full * 0.75);
      const strong = 1 - mix;
      // From light: dusk, warm near the sun. From dark: the glow of the sun that comes out.
      if (dark) {
        glow.addColorStop(0, `rgb(${DAWN} / ${0.5 * (1 - covered) * strong})`);
        glow.addColorStop(0.35, `rgb(${DAWN} / ${0.2 * (1 - covered) * strong})`);
        glow.addColorStop(1, `rgb(${TWILIGHT} / ${0.3 * (1 - covered) * strong})`);
      } else {
        glow.addColorStop(0, `rgb(${DAWN} / ${0.35 * covered * strong})`);
        glow.addColorStop(0.3, `rgb(${TWILIGHT} / ${0.5 * covered * strong})`);
        glow.addColorStop(1, `rgb(${TWILIGHT} / ${0.68 * covered * strong})`);
      }
      pen.fillStyle = glow;
      pen.fillRect(0, 0, w, h);
      // Halfway from one page to the other: blue dusk instead of grey
      const dusk = pen.createRadialGradient(sun.x, sun.y, sun.r, sun.x, sun.y, full * 0.8);
      const half = 4 * mix * (1 - mix);
      dusk.addColorStop(0, `rgb(${DAWN} / ${0.6 * half})`);
      dusk.addColorStop(0.28, `rgb(196 118 130 / ${0.5 * half})`);
      dusk.addColorStop(0.7, `rgb(84 86 150 / ${0.62 * half})`);
      dusk.addColorStop(1, `rgb(58 60 118 / ${0.66 * half})`);
      pen.fillStyle = dusk;
      pen.fillRect(0, 0, w, h);
      pen.save(); // the switch itself stays clear
      pen.globalCompositeOperation = 'destination-out';
      pen.beginPath();
      if (pen.roundRect) pen.roundRect(box.left, box.top, box.width, box.height, box.height / 2);
      else pen.rect(box.left, box.top, box.width, box.height);
      pen.fill();
      pen.restore();
    }
    if (!flight) return;
    const { sun, out, all, since } = flight;
    const gone = (now - since) / (out ? OUT : BACK);
    if (gone >= 1) {
      flight = null;
      return end();
    }
    const colours = out ? DARK : LIGHT;
    const paths = colours.map(() => new Path2D());
    for (const x of all) {
      const age = (gone - x.late) / (1 - x.late);
      if (age <= 0 || age >= 1) continue;
      const way = out ? age : 1 - age ** 1.6;
      const [ax, ay] = place(x, way, sun.r);
      const [bx, by] = place(x, Math.max(0, way - x.long * (1 - 0.5 * way)), sun.r);
      const path = paths[Math.max(0, Math.min(colours.length - 1, Math.floor((gone * 1.15 + x.warm) * colours.length)))];
      path.moveTo(sun.x + ax, sun.y + ay);
      path.lineTo(sun.x + bx, sun.y + by);
    }
    pen.lineWidth = 1.25;
    paths.forEach((path, i) => {
      const fade = out ? Math.min(1, (1 - gone) * 2.2) : Math.min(1, gone * 5);
      pen.globalAlpha = fade * 0.95;
      pen.strokeStyle = colours[i];
      pen.stroke(path);
    });
    pen.globalAlpha = 1;
    wake();
  };
  const wake = () => (frame ||= requestAnimationFrame(draw));
  const end = () => {
    cancelAnimationFrame(frame);
    el.remove();
  };
  return {
    el,
    end,
    shade(sun, box, covered, mix, dark) {
      light = mix >= 1 ? null : { sun, box, covered, mix, dark };
      wake();
    },
    sparks(sun, out) {
      const full = Math.hypot(w, h);
      const all = Array.from({ length: Math.min(MOST, Math.round(full * SPARKS)) }, () => {
        // Three arms, as if the rim threw them while it turned
        const arm = Math.floor(Math.random() * 3) * ((2 * Math.PI) / 3);
        const wide = some(-1, 1);
        return { angle: arm + wide * 1.25, far: full * (0.12 + 0.62 * Math.random() ** 1.5) * (1 - 0.25 * Math.abs(wide)), twist: some(1.9, 2.7), late: some(0, 0.2), long: some(0.018, 0.04), warm: some(-0.16, 0.06) };
      });
      flight = { sun, out, all, since: performance.now() };
      wake();
    },
  };
}

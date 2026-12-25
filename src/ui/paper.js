// The drawn pages of a score as a PDF file (browser): reads the shapes from the
// SVG drawing, and brings the letters.
import { hasLetters, toPdf } from '../export/pdf.js';
import { download } from '../hear/download.js';

/** @typedef {import('../export/pdf.js').Page} Page */
/** @typedef {import('../export/pdf.js').Letters} Letters */

const PLACE = '../../vendor/pdf-fonts/';
const SHARP = 6; // pixels for each unit, for letters that are drawn as a picture
const POINT = 4 / 3; // units in a "pt"

const waiting = new Map(); // file -> Promise of it
/** Fetched once; again after it failed. */
function fetched(name) {
  if (!waiting.has(name)) {
    const file = download(new URL(PLACE + name, import.meta.url));
    waiting.set(name, file);
    file.catch(() => waiting.delete(name));
  }
  return waiting.get(name);
}

/** '#rrggbb' -> [r, g, b], 0-1; null for none and for see-through. */
export function colorOf(text) {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t || t === 'none' || t === 'transparent') return null;
  const hex = /^#([0-9a-f]{3,8})$/.exec(t)?.[1];
  if (!hex) return [0, 0, 0];
  const wide = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
  if (wide.length === 8 && wide.endsWith('00')) return null;
  return [0, 2, 4].map((i) => parseInt(wide.slice(i, i + 2), 16) / 255);
}

const GIVEN = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'font-size', 'font-weight', 'font-style', 'font-family'];

/** The shapes of one drawn page, in the order they are painted. @param {SVGSVGElement} svg @returns {Page} */
export function shapesOf(svg) {
  const { width, height } = svg.viewBox.baseVal;
  const shapes = [];
  const num = (el, name) => Number(el.getAttribute(name) ?? 0);
  const walk = (el, above) => {
    const has = { ...above };
    for (const name of GIVEN) {
      const value = el.getAttribute(name) || el.style?.getPropertyValue(name);
      if (value) has[name] = value;
    }
    const lines = { fill: colorOf(has.fill), stroke: colorOf(has.stroke), width: parseFloat(has['stroke-width']), dash: (has['stroke-dasharray'].match(/[\d.]+/g) ?? []).map(Number) };
    if (el.tagName === 'path') shapes.push({ kind: 'path', d: el.getAttribute('d'), ...lines });
    else if (el.tagName === 'rect') {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((name) => num(el, name));
      shapes.push({ kind: 'path', d: `M${x} ${y}H${x + w}V${y + h}H${x}Z`, ...lines });
    } else if (el.tagName === 'text' && el.textContent.trim()) {
      const bold = has['font-weight'] === 'bold' || Number(has['font-weight']) >= 600;
      const size = parseFloat(has['font-size']) * (has['font-size'].endsWith('pt') ? POINT : 1);
      shapes.push({ kind: 'text', x: num(el, 'x'), y: num(el, 'y'), size, text: el.textContent, style: `${bold ? 'bold' : ''}${has['font-style'] === 'italic' ? 'italic' : ''}` || 'regular', fill: lines.fill ?? [0, 0, 0] });
    } else for (const child of el.children) walk(child, has);
  };
  walk(svg, { fill: '#000000', stroke: 'none', 'stroke-width': '1', 'stroke-dasharray': 'none', 'font-size': '10px', 'font-weight': 'normal', 'font-style': 'normal', 'font-family': 'serif' });
  return { width, height, shapes };
}

/** Letters that our fonts do not have (a Japanese title, for one) are drawn with the device's own, as a picture. */
function drawn({ x, y, size, text, style }) {
  const canvas = document.createElement('canvas');
  const font = `${style.includes('italic') ? 'italic ' : ''}${style.includes('bold') ? 'bold ' : ''}${size * SHARP}px "Times New Roman", serif`;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.font = font;
  const [up, down] = [size * 1.1, size * 0.4];
  const w = pen.measureText(text).width / SHARP + 2;
  canvas.width = Math.ceil(w * SHARP);
  canvas.height = Math.ceil((up + down) * SHARP);
  pen.font = font; // a canvas forgets it with a new size
  pen.fillText(text, 0, up * SHARP);
  const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
  return { kind: 'image', x, y: y - up, w: canvas.width / SHARP, h: canvas.height / SHARP, pixels: { width: canvas.width, height: canvas.height, gray: Uint8Array.from({ length: canvas.width * canvas.height }, (_, i) => 255 - data[4 * i + 3]) } };
}

/**
 * @param {SVGSVGElement[]} svgs one for each page
 * @param {string} [title]
 * @returns {Promise<Uint8Array>}
 */
export async function pdfOf(svgs, title) {
  const pages = svgs.map(shapesOf);
  /** @type {Letters} */
  const letters = JSON.parse(new TextDecoder().decode(await fetched('fonts.json')));
  const styles = new Set(['regular']);
  for (const page of pages) {
    page.shapes = page.shapes.map((s) => {
      if (s.kind !== 'text') return s;
      if (!hasLetters(letters, s.text)) return drawn(s);
      styles.add(s.style);
      return s;
    });
  }
  const fonts = Object.fromEntries(await Promise.all([...styles].map(async (style) => [style, new Uint8Array(await fetched(`${style}.ttf`))])));
  return toPdf(pages, { title, letters, fonts });
}

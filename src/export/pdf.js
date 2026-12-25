// Drawn pages -> a PDF file. The lines and curves stay lines and curves, so the
// sheet is sharp at every size, and the letters come with it, in fonts of its own
// (vendor/pdf-fonts). Pure: src/ui/paper.js reads the shapes from the drawing.

/** @typedef {[number, number, number]} Color red, green, blue, 0-1 */
/**
 * @typedef {{kind:'path', d:string, fill:Color|null, stroke:Color|null, width:number, dash:number[]}} PathShape d: as in SVG, capital letters only
 * @typedef {{kind:'text', x:number, y:number, size:number, text:string, style:string, fill:Color}} TextShape style: of fonts.json
 * @typedef {{kind:'image', x:number, y:number, w:number, h:number, pixels:{width:number, height:number, gray:Uint8Array}}} ImageShape
 * @typedef {{width:number, height:number, shapes:(PathShape|TextShape|ImageShape)[]}} Page y grows downwards
 */
/** @typedef {{chars:string, styles:Record<string, {name:string, ascent:number, descent:number, cap:number, box:number[], angle:number, widths:number[]}>}} Letters fonts.json */

const PAPER = [595.28, 841.89]; // points, A4
const MARGIN = 28.35; // 1 cm, like the printed sheet
const FOOT = 20; // points from the lower edge to the page number
const FOOT_SIZE = 9;

/** A number as short as it can be. */
const n = (x) => String(+x.toFixed(2));

/** An SVG arc from (x0, y0) as Bézier curves: [x1, y1, x2, y2, x, y] each. */
function arc(x0, y0, rx, ry, turn, large, sweep, x, y) {
  if (!rx || !ry || (x0 === x && y0 === y)) return [[x0, y0, x, y, x, y]];
  const [sin, cos] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
  const [dx, dy] = [(x0 - x) / 2, (y0 - y) / 2];
  const [u, v] = [cos * dx + sin * dy, cos * dy - sin * dx];
  const grow = Math.sqrt(Math.max(1, (u / rx) ** 2 + (v / ry) ** 2)); // too small to reach: as large as needed
  [rx, ry] = [Math.abs(rx) * grow, Math.abs(ry) * grow];
  const away = Math.sqrt(Math.max(0, (rx * ry) ** 2 / ((rx * v) ** 2 + (ry * u) ** 2) - 1)) * (large === sweep ? -1 : 1);
  const [cu, cv] = [(away * rx * v) / ry, (-away * ry * u) / rx];
  const from = Math.atan2((v - cv) / ry, (u - cu) / rx);
  let round = Math.atan2((-v - cv) / ry, (-u - cu) / rx) - from;
  if (sweep && round < 0) round += 2 * Math.PI;
  if (!sweep && round > 0) round -= 2 * Math.PI;
  const at = (p, q) => [cos * (cu + rx * p) - sin * (cv + ry * q) + (x0 + x) / 2, sin * (cu + rx * p) + cos * (cv + ry * q) + (y0 + y) / 2];
  const parts = Math.max(1, Math.ceil(Math.abs(round) / (Math.PI / 2) - 1e-9));
  const step = round / parts;
  const reach = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: parts }, (_, i) => {
    const [a, b] = [from + i * step, from + (i + 1) * step];
    return [
      ...at(Math.cos(a) - reach * Math.sin(a), Math.sin(a) + reach * Math.cos(a)),
      ...at(Math.cos(b) + reach * Math.sin(b), Math.sin(b) - reach * Math.cos(b)),
      ...at(Math.cos(b), Math.sin(b)),
    ];
  });
}

const NEEDS = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, A: 7, Z: 0 };

/** The outline of an SVG path as PDF operators. @param {string} d */
export function outline(d) {
  const out = [];
  let [x, y, x0, y0] = [0, 0, 0, 0];
  const curve = (c) => out.push(`${c.map(n).join(' ')} c`);
  for (const [, letter, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const needs = NEEDS[letter];
    if (needs === undefined) throw new Error(`Path command ${letter} is not known`);
    const all = (rest.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    if (letter === 'Z') {
      out.push('h');
      [x, y] = [x0, y0];
    }
    for (let i = 0; needs && i + needs <= all.length; i += needs) {
      const v = all.slice(i, i + needs);
      if (letter === 'M' && !i) {
        [x0, y0] = v;
        out.push(`${v.map(n).join(' ')} m`);
      } else if (letter === 'C') curve(v);
      else if (letter === 'Q') curve([x + (2 / 3) * (v[0] - x), y + (2 / 3) * (v[1] - y), v[2] + (2 / 3) * (v[0] - v[2]), v[3] + (2 / 3) * (v[1] - v[3]), v[2], v[3]]);
      else if (letter === 'A') arc(x, y, v[0], v[1], v[2], Boolean(v[3]), Boolean(v[4]), v[5], v[6]).forEach(curve);
      else out.push(`${n(letter === 'V' ? x : v[0])} ${n(letter === 'V' ? v[0] : letter === 'H' ? y : v[1])} l`);
      [x, y] = letter === 'H' ? [v[0], y] : letter === 'V' ? [x, v[0]] : v.slice(-2);
    }
  }
  return out.join('\n');
}

const tidy = (text) => text.normalize('NFC');
/** Whether the fonts have every letter of a text. @param {Letters} letters */
export const hasLetters = (letters, text) => [...tidy(text)].every((c) => letters.chars.includes(c));
/** How wide a text is. @param {Letters} letters */
export const textWidth = (letters, { text, style, size }) => [...tidy(text)].reduce((w, c) => w + (letters.styles[style].widths[letters.chars.indexOf(c)] ?? 0), 0) * (size / 1000);

const hex4 = (x) => x.toString(16).padStart(4, '0');
const utf16 = (text) => Array.from({ length: text.length }, (_, i) => hex4(text.charCodeAt(i))).join('');

/** What draws a page. */
function contents({ width, height, shapes }, letters, foot, images) {
  const scale = Math.min((PAPER[0] - 2 * MARGIN) / width, (PAPER[1] - 2 * MARGIN) / height);
  const out = [`q ${+scale.toFixed(5)} 0 0 ${-scale.toFixed(5)} ${n((PAPER[0] - scale * width) / 2)} ${n(PAPER[1] - MARGIN)} cm 4 M`];
  const now = { fill: '0,0,0', stroke: '0,0,0', width: 1, dash: '' }; // what is set already
  const set = (name, value, words) => {
    if (now[name] === String(value)) return;
    now[name] = String(value);
    out.push(words);
  };
  const paint = (fill) => set('fill', fill, `${fill.map(n).join(' ')} rg`);
  const write = (shape) => {
    const glyphs = [...tidy(shape.text)].map((c) => hex4(letters.chars.indexOf(c) + 1)).join('');
    out.push(`BT /${shape.style} ${n(shape.size)} Tf 1 0 0 -1 ${n(shape.x)} ${n(shape.y)} Tm <${glyphs}> Tj ET`);
  };
  for (const shape of shapes) {
    if (shape.kind === 'text') {
      paint(shape.fill);
      write(shape);
    } else if (shape.kind === 'image') {
      images.push(shape.pixels);
      out.push(`q ${n(shape.w)} 0 0 ${n(-shape.h)} ${n(shape.x)} ${n(shape.y + shape.h)} cm /i${images.length - 1} Do Q`);
    } else if (shape.fill || shape.stroke) {
      if (shape.fill) paint(shape.fill);
      if (shape.stroke) {
        set('stroke', shape.stroke, `${shape.stroke.map(n).join(' ')} RG`);
        set('width', shape.width, `${n(shape.width)} w`);
        set('dash', shape.dash, `[${shape.dash.map(n).join(' ')}] 0 d`);
      }
      out.push(outline(shape.d), shape.fill ? (shape.stroke ? 'B' : 'f') : 'S');
    }
  }
  out.push('Q');
  if (foot) {
    const shape = { text: foot, style: 'regular', size: FOOT_SIZE };
    out.push(`0 g BT /regular ${FOOT_SIZE} Tf ${n((PAPER[0] - textWidth(letters, shape)) / 2)} ${FOOT} Td <${[...foot].map((c) => hex4(letters.chars.indexOf(c) + 1)).join('')}> Tj ET`);
  }
  return out.join('\n');
}

/** Pack bytes the way PDF knows; null where the browser cannot. */
async function packed(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}

/**
 * @param {Page[]} pages
 * @param {{title?:string, letters:Letters, fonts:Record<string, Uint8Array>}} opts letters: fonts.json; fonts: the
 *   font file of each style that is used, and of "regular" for the page numbers
 * @returns {Promise<Uint8Array>}
 */
export async function toPdf(pages, { title = '', letters, fonts }) {
  const parts = []; // of the file
  const starts = [0]; // where each object starts; object 0 is none
  let length = 0;
  const encoder = new TextEncoder();
  const add = (bytes) => {
    const b = typeof bytes === 'string' ? encoder.encode(bytes) : bytes;
    parts.push(b);
    length += b.length;
  };
  /** Numbers are given first, so that objects can name each other. */
  let count = 0;
  const number = () => ++count;
  const object = (id, body) => {
    starts[id] = length;
    add(`${id} 0 obj\n${body}\nendobj\n`);
  };
  const stream = async (id, bytes, more = '') => {
    const small = await packed(bytes);
    starts[id] = length;
    add(`${id} 0 obj\n<<${more}${small ? '/Filter/FlateDecode' : ''}/Length ${(small ?? bytes).length}>>\nstream\n`);
    add(small ?? bytes);
    add('\nendstream\nendobj\n');
  };

  add('%PDF-1.5\n');
  add(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a)); // tells mail programs that this is no text
  const [catalog, tree, info, resources] = [number(), number(), number(), number()];
  const images = [];
  const sheets = pages.map((page, i) => ({ id: number(), content: number(), text: contents(page, letters, pages.length > 1 ? `${i + 1} / ${pages.length}` : '', images) }));
  object(catalog, `<</Type/Catalog/Pages ${tree} 0 R/ViewerPreferences<</DisplayDocTitle true>>>>`);
  object(tree, `<</Type/Pages/Count ${sheets.length}/Kids[${sheets.map((s) => `${s.id} 0 R`).join(' ')}]/MediaBox[0 0 ${PAPER.join(' ')}]/Resources ${resources} 0 R>>`);
  object(info, `<</Title<feff${utf16(title.normalize('NFC'))}>/Creator(Noctave)/Producer(Noctave)>>`);
  for (const s of sheets) {
    object(s.id, `<</Type/Page/Parent ${tree} 0 R/Contents ${s.content} 0 R>>`);
    await stream(s.content, encoder.encode(s.text));
  }

  const [names, pictures] = [[], []];
  const chars = [...letters.chars];
  const codes = number(); // which letter each glyph is, so that the text can be searched and copied
  const rows = chars.map((c, i) => `<${hex4(i + 1)}> <${utf16(c)}>`);
  const blocks = Array.from({ length: Math.ceil(rows.length / 100) }, (_, i) => rows.slice(100 * i, 100 * (i + 1)));
  await stream(codes, encoder.encode(`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo <</Registry(Adobe)/Ordering(UCS)/Supplement 0>> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <ffff>
endcodespacerange
${blocks.map((b) => `${b.length} beginbfchar\n${b.join('\n')}\nendbfchar`).join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`));
  for (const [style, file] of Object.entries(fonts)) {
    const { name, ascent, descent, cap, box, angle, widths } = letters.styles[style];
    const [font, own, about, data] = [number(), number(), number(), number()];
    names.push(`/${style} ${font} 0 R`);
    object(font, `<</Type/Font/Subtype/Type0/BaseFont/${name}/Encoding/Identity-H/DescendantFonts[${own} 0 R]/ToUnicode ${codes} 0 R>>`);
    object(own, `<</Type/Font/Subtype/CIDFontType2/BaseFont/${name}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ${about} 0 R/CIDToGIDMap/Identity/DW 500/W[1[${widths.join(' ')}]]>>`);
    object(about, `<</Type/FontDescriptor/FontName/${name}/Flags ${angle ? 70 : 6}/FontBBox[${box.join(' ')}]/ItalicAngle ${angle}/Ascent ${ascent}/Descent ${descent}/CapHeight ${cap}/StemV ${style.startsWith('bold') ? 140 : 80}/FontFile2 ${data} 0 R>>`);
    await stream(data, file, `/Length1 ${file.length}`);
  }
  for (const [i, { width, height, gray }] of images.entries()) {
    const id = number();
    pictures.push(`/i${i} ${id} 0 R`);
    await stream(id, gray, `/Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceGray/BitsPerComponent 8`);
  }
  object(resources, `<</Font<<${names.join('')}>>/XObject<<${pictures.join('')}>>>>`);

  const table = length;
  add(`xref\n0 ${count + 1}\n0000000000 65535 f \n${starts.slice(1).map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<</Size ${count + 1}/Root ${catalog} 0 R/Info ${info} 0 R>>\nstartxref\n${table}\n%%EOF\n`);
  const file = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    file.set(p, at);
    at += p.length;
  }
  return file;
}

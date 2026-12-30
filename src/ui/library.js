// "My sheets": the list on the start of the Transcribe tab. A tap opens a
// sheet; "Edit" shows the buttons that delete one.
import { clock } from './clock.js';
import { drawSong } from './song-picture.js';

const FEW = 6; // sheets that are shown before "Show all"
const MANY = 9; // from here on there is a box to look for a name
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'numeric', year: 'numeric' }); // the same in both languages
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase(); // "roi em" finds "Rời Em"

const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });

/**
 * @param {(id:string)=>any} $
 * @param {ReturnType<typeof import('../library/library.js').createLibrary>} library
 * @param {(card:import('../library/store.js').Kept)=>void} onOpen
 */
export function initLibrary($, library, onOpen) {
  const ui = { box: $('tx-library'), edit: $('tx-library-edit'), find: $('tx-library-find'), list: $('tx-library-list'), none: $('tx-library-none'), all: $('tx-library-all') };
  let cards = [];
  let editing = false;
  let asked = ''; // the sheet that is about to be deleted
  let whole = false; // the long list

  /** @type {Map<string, HTMLCanvasElement>} the picture of each version of a sheet; made once */ const pictures = new Map();
  const waiting = [];
  let painting = false;
  /** One after the other, when there is nothing better to do. */
  const paint = async () => {
    if (painting) return;
    painting = true;
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { card, canvas } = next;
      const sheet = card && (await library.peek(card.id).catch(() => null));
      if (sheet) drawSong(canvas, sheet.notes ?? [], card.seconds);
      await new Promise((rest) => setTimeout(rest));
    }
    painting = false;
  };
  /** Only what is looked at: the list may be long, or not on the page yet. */
  const seen = new IntersectionObserver((all) => {
    for (const { target, isIntersecting } of all) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      waiting.push({ card: cards.find((c) => pictures.get(markOf(c)) === target), canvas: target });
    }
    paint();
  }, { rootMargin: '200px' });
  const markOf = (card) => `${card.id} ${card.paper}`;
  const picture = (card) => {
    const mark = markOf(card);
    if (!pictures.has(mark)) {
      const canvas = Object.assign(document.createElement('canvas'), { className: 'lib-picture' });
      canvas.setAttribute('aria-hidden', 'true');
      pictures.set(mark, canvas);
      seen.observe(canvas);
    }
    return pictures.get(mark);
  };

  const row = (card) => {
    const li = el('li');
    const open = el('button', 'lib-open');
    open.type = 'button';
    const name = el('span', 'lib-name', card.name || 'Your recording');
    name.translate = !card.name;
    const about = el('span', 'lib-about');
    about.append(el('span', '', clock(Math.round(card.seconds))), el('span', '', `${card.bpm} bpm`), el('span', '', day.format(card.made)));
    open.append(name, about, picture(card));
    open.addEventListener('click', () => onOpen(card));
    li.append(open);
    if (!editing) return li;
    const button = (text, cls, work) => {
      const b = el('button', cls, text);
      b.type = 'button';
      b.addEventListener('click', work);
      return b;
    };
    if (asked !== card.id) {
      li.append(button('Delete', 'btn small', () => {
        asked = card.id;
        draw();
        ui.list.querySelector('.lib-sure button')?.focus();
      }));
      return li;
    }
    const sure = el('div', 'lib-sure');
    sure.append(
      el('span', '', 'Delete this sheet everywhere?'),
      button('Delete it', 'btn small danger', () => {
        asked = '';
        library.remove(card.id);
      }),
      button('Keep it', 'btn small', () => {
        asked = '';
        draw();
      }),
    );
    li.append(sure);
    return li;
  };
  const draw = () => {
    ui.box.hidden = !cards.length;
    if (!cards.length) [editing, whole] = [false, false];
    ui.edit.textContent = editing ? 'Done' : 'Edit';
    ui.edit.setAttribute('aria-pressed', String(editing));
    ui.find.hidden = cards.length < MANY;
    const words = ui.find.hidden ? [] : plain(ui.find.value).split(/\s+/).filter(Boolean);
    const found = cards.filter((card) => words.every((word) => plain(card.name).includes(word)));
    const some = whole || words.length || editing ? found : found.slice(0, FEW);
    ui.list.replaceChildren(...some.map(row));
    ui.none.hidden = found.length > 0;
    ui.all.hidden = some.length === found.length;
    ui.all.textContent = `Show all ${found.length}`;
  };
  ui.edit.addEventListener('click', () => {
    editing = !editing;
    asked = '';
    draw();
  });
  ui.find.addEventListener('input', draw);
  ui.all.addEventListener('click', () => {
    whole = true;
    draw();
  });
  library.watch((now) => {
    cards = now;
    draw();
  });
}

// Songs as a present, inside the login window of the admin: for whom, how many, a look at whom that is, and then they are there.
import { songsOf } from './buy.js';

const MOST = 1_000_000;
const UID = /^[\w-]{20,128}$/;
const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What was typed: an address or the uid of an account, and a number. problem: what is wrong with it. */
export function readGift(who, many) {
  const to = who.trim();
  const songs = Number(many.replace(/[\s.,]/g, ''));
  if (!MAIL.test(to) && !UID.test(to)) return { problem: 'Type the email of the account, or its User UID from Firebase.' };
  if (!Number.isInteger(songs) || songs < 1 || songs > MOST) return { problem: 'Type how many songs, from 1 to 1,000,000.' };
  return { to, songs };
}

/** Same arguments as initBuy. */
export function initGift($, account, { turnTo, withService, say }) {
  const ui = {
    open: $('ac-gift'), box: $('gift'), form: $('gift-form'), who: $('gift-who'), many: $('gift-many'),
    sure: $('gift-sure'), to: $('gift-to'), has: $('gift-has'), give: $('gift-give'), back: $('gift-back'),
  };
  let gift = null; // {to: {uid, email}, songs, id}
  const view = { el: ui.box, title: () => 'Give songs', lead: () => 'The songs are there at once, and nobody has to pay.' };
  /** The form, or the question whether this is right. */
  const draw = () => {
    ui.form.hidden = Boolean(gift);
    ui.sure.hidden = !gift;
    if (!gift) return;
    ui.to.textContent = gift.to.email || gift.to.uid;
    ui.has.textContent = `Paid songs left until now: ${gift.to.left}`;
    ui.give.textContent = `Give ${songsOf(gift.songs)}`;
  };
  const again = () => {
    gift = null;
    draw();
  };

  const show = () => {
    again();
    turnTo(view);
  };
  ui.open.addEventListener('click', show);
  ui.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { to, songs, problem } = readGift(ui.who.value, ui.many.value);
    if (problem) return say(problem, true);
    let found = null;
    if (!(await withService(async (service) => { found = await service.find(to); }))) return;
    if (!found.uid) {
      return say(found.isOld ? 'Accounts cannot be found by email yet: the database needs its new rules, see docs/login-setup.md. The User UID from Firebase works already.'
        : 'This email is not on your list yet. The person has to open Noctave once more while logged in, or reload it. The User UID from Firebase works at once.', true);
    }
    gift = { to: found, songs, id: crypto.randomUUID() };
    draw();
    ui.give.focus();
  });
  ui.give.addEventListener('click', async () => {
    const { to, songs, id } = gift;
    if (!(await withService((service) => service.present(to, songs, id), `${songsOf(songs)} given to ${to.email || to.uid}.`))) return;
    ui.who.value = ui.many.value = '';
    again();
  });
  ui.back.addEventListener('click', () => {
    say('');
    again();
    ui.who.focus();
  });

  return {
    /** The page with this address in it. @param {string} email */
    giveTo(email) {
      ui.who.value = email;
      show();
      ui.many.focus();
    },
  };
}

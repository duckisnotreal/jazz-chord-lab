// The admin panel, inside the login window: how many people there are, how many
// sheets they make, what came in, and who came last. The database answers these
// questions to the admin only (firebase/firestore.rules); hiding this page is not what keeps it closed.
import { FREE_SONGS } from '../account/limits.js';
import { money } from '../account/pay.js';

const DAYS = 14; // in the picture
const WEEK = 7;
const day = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit' });
const date = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
const count = (n) => n.toLocaleString('en-US');

const el = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });

/** When the last `n` days began, and the coming one, by the clock of this device. A day may have 23 or 25 hours. @param {Date} now */
export const daysUntil = (now, n = DAYS) => Array.from({ length: n + 1 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n + 1 + i).getTime());

/**
 * What came in, from the payments. Without songs it was looked after in another way, and a present has no price.
 * @param {{songs?:number, price?:number, at:number}[]} payments
 */
export function earned(payments, now = new Date()) {
  const paid = payments.filter((p) => p.songs > 0 && p.price > 0);
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const sum = (list) => list.reduce((all, p) => all + p.price, 0);
  return { all: sum(paid), month: sum(paid.filter((p) => p.at >= month)), buyers: new Set(paid.map((p) => p.uid)).size };
}

/** Same arguments as initBuy, and what opens the page for a present. */
export function initAdmin($, account, { turnTo, withService }, { giveTo }) {
  const ui = { open: $('ac-admin'), box: $('admin'), old: $('admin-old'), facts: $('admin-facts'), chart: $('admin-chart'), days: $('admin-days'), people: $('admin-people'), more: $('admin-more'), again: $('admin-again') };
  const view = { el: ui.box, title: () => 'Admin panel', lead: () => 'Only your account can open this.' };
  let last = null; // where the list goes on

  /** One number. What the database does not tell yet is a dash. */
  const fact = (name, value, more = '') => {
    const box = el('div');
    box.append(el('dt', name), el('dd', value ?? '–', 'admin-number'));
    if (more) box.append(el('dd', more, 'muted small'));
    return box;
  };
  const drawFacts = ({ people, days, active, makers, usedUp, free, paid, payments, manyPayments }) => {
    const week = days && days.slice(-WEEK).reduce((all, n) => all + n, 0);
    const came = payments && earned(payments);
    ui.facts.replaceChildren(
      fact('People', people === null ? null : count(people), makers === null ? '' : `${count(makers)} made a free sheet`),
      fact('New this week', week === null ? null : count(week), days ? `${count(days.at(-1))} today` : ''),
      fact('Active this week', active === null ? null : count(active), active === null ? '' : 'made a new sheet'),
      fact('Sheets made', free === null || paid === null ? null : count(free + paid), free === null || paid === null ? '' : `${count(free)} free, ${count(paid)} paid`),
      fact('Used all free songs', usedUp === null ? null : count(usedUp), came ? `${count(came.buyers)} bought songs` : ''),
      fact('Money this month', came && money(came.month), !came ? '' : manyPayments ? `${money(came.all)} in the newest payments` : `${money(came.all)} in all`),
    );
  };
  const drawDays = (days, starts) => {
    ui.chart.hidden = !days;
    if (!days) return;
    const most = Math.max(1, ...days);
    ui.days.replaceChildren(...days.map((n, i) => {
      const li = el('li');
      const bar = el('i');
      bar.style.height = `${(n / most) * 100}%`;
      const when = day.format(starts[i]);
      li.title = `${when}: ${n}`;
      const number = el('b', n ? count(n) : '');
      const name = el('span', i === 0 || i === days.length - 1 || i === Math.floor(days.length / 2) ? when : '');
      number.ariaHidden = bar.ariaHidden = name.ariaHidden = 'true';
      li.append(number, bar, name, el('span', `${when}: ${n}`, 'visually-hidden'));
      li.translate = false;
      return li;
    }));
  };
  const row = ({ uid, email, joined, used, left, at }) => {
    const li = el('li');
    const mail = el('b', email, 'admin-mail');
    mail.translate = false;
    li.append(mail);
    if (uid === account.state.uid) {
      li.append(el('span', 'You', 'muted small'));
      return li;
    }
    if (used !== null) li.append(el('span', `${used} of ${FREE_SONGS} free songs used`));
    if (left) li.append(el('span', left === 1 ? '1 paid song left' : `${left} paid songs left`, 'shop-sent'));
    if (joined) li.append(el('span', `Joined ${date.format(joined)}`, 'muted small'));
    if (at) li.append(el('span', `Last new sheet ${date.format(at)}`, 'muted small'));
    const give = el('button', 'Give songs', 'ac-link');
    give.type = 'button';
    give.setAttribute('aria-label', `Give songs to ${email}`);
    give.addEventListener('click', () => giveTo(email));
    li.append(give);
    return li;
  };
  const drawPeople = (page, isFirst) => {
    if (isFirst) ui.people.replaceChildren();
    ui.people.append(...page.people.map(row));
    last = page.last;
    ui.more.hidden = !last;
  };

  const show = () => withService(async (service) => {
    const starts = daysUntil(new Date());
    const [numbers, page] = await Promise.all([service.numbers(starts, starts.at(-1 - WEEK)), service.newest()]);
    ui.old.hidden = !numbers.isOld;
    drawFacts(numbers);
    drawDays(numbers.days, starts);
    drawPeople(page, true);
    turnTo(view);
  });
  ui.open.addEventListener('click', show);
  ui.again.addEventListener('click', show);
  ui.more.addEventListener('click', () => withService(async (service) => drawPeople(await service.newest(last), false)));
}

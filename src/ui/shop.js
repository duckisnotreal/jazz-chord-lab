// The admin's payments, inside the login window: who waits for songs, and what
// is for sale. The bank tells the admin that money came and with which code;
// one tap here gives the songs to the account behind the code.
import { BANKS, isAccount, money, vietQr } from '../account/pay.js';
import { SELLS, songsOf } from './buy.js';
import { qrPicture } from './qr.js';

const LOOK_AGAIN = 60_000; // ms; each look reads up to 200 documents, and 50,000 a day are free
const LOOKS = 30; // then the page rests until it is opened again
const FIRST = { bank: BANKS[0][0], account: '', songs: 2, price: 10_000, on: true, contact: '' }; // before anything was set
const when = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const el = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });

/** Same arguments as initBuy. */
export function initShop($, account, { turnTo, redraw, withService, say }) {
  const ui = {
    open: $('ac-shop'), box: $('shop'), none: $('shop-none'), orders: $('shop-orders'), again: $('shop-again'), paidBox: $('shop-paid-box'), paid: $('shop-paid'),
    set: $('shop-set'), form: $('shop-form'), bank: $('shop-bank'), account: $('shop-account'), songs: $('shop-songs'), price: $('shop-price'), contact: $('shop-contact'), on: $('shop-on'),
    test: $('shop-test'), qr: $('shop-qr'), lost: $('shop-lost'), restBox: $('shop-rest-box'), rest: $('shop-rest'),
    auto: $('shop-auto'), connect: $('shop-connect'), key: $('shop-key'), url: $('shop-url'), secret: $('shop-secret'), autoBox: $('shop-auto-box'),
  };
  const server = new URL('sepay', location.origin + location.pathname.replace(/[^/]*$/, '')); // where SePay sends its messages
  const site = () => (SELLS ? new URL('.', server).href : shop?.site ?? ''); // where songs are sold: the old address leads there
  let shop = null;
  let orders = [];
  let lost = [];
  let since = 0; // when SePay was connected
  let asked = ''; // the person whose payment is being entered
  let looking = 0;
  const view = {
    el: ui.box,
    title: () => 'Payments',
    lead: () => (!shop ? 'First say where the money goes, below.' : since ? 'SePay tells when money comes, and the songs are given by themselves.' : 'When your bank shows money with one of these codes, tap "The money is here".'),
  };

  /** How many songs that much money buys. */
  const worth = (price) => (shop ? Math.floor(price / shop.price) * shop.songs : 0);
  /** A button that does something with the service, after which the lists are read again. */
  const button = (text, cls, work) => {
    const it = el('button', text, cls);
    it.type = 'button';
    it.addEventListener('click', () => withService(async (service) => {
      await work(service);
      await look(false);
    }));
    return it;
  };
  const row = (order) => {
    const li = el('li');
    const code = el('b', order.code, 'shop-code');
    const mail = el('span', order.email, 'shop-mail');
    code.translate = mail.translate = false;
    const isPaid = order.state === 'paid'; // what came may be less or more than what was ordered
    li.append(code, el('span', money((isPaid && order.came) || order.price), 'shop-price'), el('span', songsOf((isPaid && order.got) || order.songs)), mail, el('span', when.format(order.paid || order.at), 'muted small'));
    if (order.state === 'sent') li.append(el('span', 'says it is paid', 'shop-sent'));
    if (asked !== order.uid) {
      const here = el('button', 'The money is here', 'btn small');
      here.type = 'button';
      here.addEventListener('click', () => {
        asked = order.uid;
        draw();
        ui.box.querySelector('.shop-ask input')?.focus();
      });
      li.append(here);
      if (order.state === 'sent') li.append(button('No money came', 'ac-link', (service) => service.refuse(order.uid)));
      return li;
    }
    // How much came is asked: it may be less or more than what was ordered last.
    const form = el('form', '', 'shop-ask');
    const label = el('label', `How much came with ${order.code}?`);
    const input = Object.assign(document.createElement('input'), { type: 'text', inputMode: 'numeric', value: order.price.toLocaleString('en-US') });
    const give = el('button', '', 'btn small primary');
    const cancel = el('button', 'Cancel', 'ac-link');
    give.type = 'submit';
    cancel.type = 'button';
    const price = () => Number(input.value.replace(/\D/g, ''));
    // Paid as ordered: that counts, also when the shop has another price by now.
    const songs = () => (price() === order.price ? order.songs : worth(price()));
    const count = () => {
      give.textContent = `Give ${songsOf(songs())}`;
      give.disabled = !songs();
    };
    input.addEventListener('input', count);
    count();
    label.append(input);
    form.append(label, give, cancel);
    cancel.addEventListener('click', () => {
      asked = '';
      draw();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!songs()) return;
      const [n, came] = [songs(), price()];
      const ok = await withService((service) => service.give(order, { songs: n, price: came }), `${songsOf(n)} given to ${order.email}.`);
      asked = '';
      await look(!ok);
    });
    li.append(form);
    return li;
  };
  /** Money that came, but nobody got songs for it. */
  const lostRow = (slip) => {
    const li = el('li');
    const code = el('b', slip.code, 'shop-code');
    const mail = el('span', orders.find((o) => o.uid === slip.uid)?.email ?? '', 'shop-mail');
    code.translate = mail.translate = false;
    const songs = slip.uid ? worth(slip.price) : 0;
    const why = songs ? 'You gave songs by hand for this code. Is it the same payment?' : slip.uid ? 'Too little for a song' : 'Nobody has this code';
    li.append(code, el('span', money(slip.price), 'shop-price'), el('span', why, 'shop-sent'), mail, el('span', when.format(slip.at), 'muted small'));
    if (songs) li.append(button(`Give ${songsOf(songs)}`, 'btn small', (service) => service.settle(slip, songs)));
    li.append(button(songs ? 'The same payment' : 'Done', songs ? 'ac-link' : 'btn small', (service) => service.settle(slip)));
    return li;
  };
  const draw = () => {
    const newest = (a, b) => (b.paid || b.at) - (a.paid || a.at);
    const by = (state) => orders.filter((o) => o.state === state).sort(newest);
    const [sent, open, paid] = ['sent', 'open', 'paid'].map(by);
    // Without SePay the admin looks for every order; with it, for those that say that something went wrong.
    const now = since ? sent : [...sent, ...open];
    const rest = since ? open : [];
    ui.lost.replaceChildren(...lost.map(lostRow));
    ui.orders.replaceChildren(...now.map(row));
    ui.rest.replaceChildren(...rest.map(row));
    ui.paid.replaceChildren(...paid.map(row));
    ui.none.hidden = now.length + lost.length > 0;
    ui.restBox.hidden = !rest.length;
    ui.paidBox.hidden = !paid.length;
    mark();
  };
  /** The red dot, and the number on the button. */
  const mark = () => {
    const waiting = orders.filter((o) => o.state === 'sent').length + lost.length;
    ui.open.textContent = waiting ? `Payments (${waiting})` : 'Payments';
    $('ac-open').toggleAttribute('data-waiting', waiting > 0);
  };
  /** The newest orders. Without a word when the line is gone for a moment. */
  const look = async (quiet = true) => {
    const { service, state } = account;
    if (!service || !state.admin) return;
    try {
      [orders, lost, since] = await Promise.all([service.orders(), service.lost(), service.connected()]);
      if (asked) mark(); // what is being typed stays
      else draw();
    } catch (err) {
      if (!quiet) throw err;
    }
  };

  const fill = () => {
    const now = shop ?? FIRST;
    for (const name of ['bank', 'account', 'songs', 'contact']) ui[name].value = String(now[name] ?? '');
    ui.price.value = now.price.toLocaleString('en-US');
    ui.on.checked = now.on;
  };
  /** SePay can only be connected where the small server is. */
  const drawAuto = (here) => {
    ui.auto.textContent = since ? `SePay is connected since ${when.format(since)}.`
      : here ? 'SePay watches your bank account and tells Noctave when money comes. Then nobody has to wait for you.'
        : 'This only works at the new address of Noctave, on Cloudflare. See docs/selling.md.';
    ui.connect.hidden = !here || !shop;
    ui.connect.textContent = since ? 'Make a new key' : 'Connect SePay';
  };
  const hasServer = () => fetch(server, { cache: 'no-store' }).then((r) => r.ok && r.json()).then((a) => a?.success === true, () => false);
  const show = () => withService(async (service) => {
    asked = '';
    shop = await service.shop();
    const [here] = await Promise.all([hasServer(), look(false)]);
    fill();
    drawAuto(here);
    ui.set.open = !shop?.on;
    ui.test.hidden = ui.key.hidden = true;
    turnTo(view);
    clearInterval(looking);
    let n = 0;
    looking = setInterval(() => {
      if (ui.box.hidden || !$('ac-dialog').open || ++n > LOOKS) return clearInterval(looking);
      if (document.visibilityState === 'visible') look();
    }, LOOK_AGAIN);
  });

  ui.bank.append(...BANKS.map(([number, name]) => Object.assign(el('option', name), { value: number })));
  ui.open.addEventListener('click', show);
  ui.again.addEventListener('click', () => {
    asked = '';
    withService(() => look(false));
  });
  let sure = false;
  ui.connect.addEventListener('click', () => {
    if (since && !sure) { // it works now, and one tap would end that
      sure = true;
      ui.connect.textContent = 'The old key stops working at once. Press again to make a new one';
      return;
    }
    sure = false;
    withService(connect);
  });
  const connect = async (service) => {
    const key = await service.connect();
    shop = { ...shop, auto: true, site: site() };
    await service.setShop(shop);
    await look(false);
    drawAuto(true);
    redraw();
    ui.secret.textContent = key;
    ui.url.textContent = server.href;
    ui.key.hidden = false;
  };
  ui.price.addEventListener('blur', () => { ui.price.value = Number(ui.price.value.replace(/\D/g, '')).toLocaleString('en-US'); });
  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = {
      on: ui.on.checked, bank: ui.bank.value, account: ui.account.value.replace(/[\s.-]/g, ''), songs: Math.round(Number(ui.songs.value)), price: Number(ui.price.value.replace(/\D/g, '')), contact: ui.contact.value.trim(), auto: since > 0, site: site(),
    };
    if (!isAccount(next.account)) return say("That doesn't look like an account number.", true);
    if (!(next.songs >= 1 && next.songs <= 100) || next.price < 1000) return say('Set how many songs, and a price of at least 1,000 ₫.', true);
    withService(async (service) => {
      await service.setShop(next);
      shop = next;
      URL.revokeObjectURL(ui.qr.src);
      ui.qr.src = URL.createObjectURL(await qrPicture(vietQr({ bank: next.bank, account: next.account, price: next.price, message: 'TEST' })));
      ui.test.hidden = false;
      drawAuto(await hasServer());
      turnTo(view);
    }, !next.on ? 'Saved. Nobody can buy songs now.' : SELLS ? 'Saved. People can buy songs now.' : 'Saved. Songs are sold at the new address of Noctave, not here.');
  });

  return { look };
}

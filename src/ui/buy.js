// Buying songs, inside the login window: how many, the QR code for the bank
// app, and the wait until the money has been seen.
import { bankName, money, vietQr } from '../account/pay.js';
import { qrPicture } from './qr.js';

const PACKS = [1, 2, 5, 10]; // of the smallest number of songs that is for sale
const LOOK_AGAIN = { byItself: 4000, byHand: 15_000 }; // ms between two looks whether the songs are there
const LOOKS = 450; // half an hour
const DAY = 24 * 3600 * 1000; // ms
/** GitHub, where Noctave began, does not allow selling. */
export const SELLS = !globalThis.location?.hostname.endsWith('.github.io');
export const songsOf = (n) => (n === 1 ? '1 song' : `${n} songs`);

/**
 * @param {(id:string)=>any} $
 * @param {ReturnType<import('../account/account.js').createAccount>} account
 * @param {{turnTo:(view:any)=>void, redraw:()=>void, withService:(work:(service:any)=>Promise<any>, done?:string)=>Promise<boolean>, say:(text:string, isProblem?:boolean)=>void}} box the window
 */
export function initBuy($, account, { turnTo, withService, say }) {
  const ui = {
    open: $('ac-buy'), wait: $('ac-waiting'), choose: $('pay-choose'), packs: $('pay-packs'), now: $('pay-now'), scan: $('pay-scan'), qr: $('pay-qr'), save: $('pay-save'),
    auto: $('pay-auto'), bank: $('pay-bank'), account: $('pay-account'), price: $('pay-price'), code: $('pay-code'), contact: $('pay-contact'), sent: $('pay-sent'), back: $('pay-back'),
    unpaid: $('pay-unpaid'), claim: $('ac-paid'),
  };
  let shop = null;
  let order = null;
  let file = null; // the QR code as a picture
  let looking = 0;
  let had = 0; // songs that were paid for before this order
  let asked = false; // the server has said what is for sale
  let again = false; // the QR code is shown once more, while the admin looks for the payment
  const on = () => SELLS && Boolean(shop?.on);
  /** Where songs are sold, when that is not here. */
  const elsewhere = () => (!SELLS && shop?.on && shop.site) || '';
  /** This person has said that the money is on its way. */
  const isSent = () => order?.state === 'sent';
  /** Ordered today, and not paid. */
  const isOpen = () => order?.state === 'open' && Date.now() - order.at < DAY;
  const isThanks = () => isSent() && !again;

  const choosing = { el: ui.choose, title: () => 'Buy songs', lead: () => '' };
  const paying = {
    el: ui.now,
    title: () => (isThanks() ? 'Thank you' : `Pay ${money(order.price)}`),
    lead: () => (isThanks() ? 'We look for your payment by hand now. Your songs appear here once it is found, usually on the same day.' : `${songsOf(order.songs)}. Scan the code with your bank app.`),
  };

  const draw = () => {
    const [sent, open] = [isSent(), isOpen()];
    ui.open.hidden = !on() && !elsewhere();
    ui.open.textContent = elsewhere() ? 'Buy songs at the new address' : sent ? 'Show the QR code again' : open ? 'Show the QR code' : 'Buy songs';
    ui.claim.hidden = !open || on(); // the shop has closed since
    ui.wait.hidden = !sent && !open;
    if (sent) ui.wait.textContent = `We are looking for your payment of ${money(order.price)}.`;
    else if (open) ui.wait.textContent = `You ordered ${songsOf(order.songs)} for ${money(order.price)}. Not paid yet.`;
  };
  /** What is for sale, and whether this person has ordered. Asked when the window opens. */
  const look = async () => {
    const { service, state } = account;
    if (!service || state.phase !== 'in' || state.admin) return;
    try {
      let paid;
      [shop, order, paid] = await Promise.all([service.shop(), service.order(), service.paid()]);
      asked = true;
      // A phone forgets this page while someone is in the bank app: go on waiting. Not for an old order that was never
      // paid: every look is one of the questions that the database answers for free.
      if ((isOpen() || (isSent() && Date.now() - order.at < DAY)) && !looking) wait(paid);
    } catch { /* no line: asked again when the window opens again */ }
    draw();
  };

  const choose = () => {
    ui.packs.replaceChildren(...PACKS.map((n) => {
      const label = document.createElement('label');
      const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'pack', value: String(n * shop.songs), className: 'visually-hidden' });
      radio.checked = order && order.state !== 'paid' ? order.songs === n * shop.songs : n === 1;
      const text = document.createElement('span');
      text.append(Object.assign(document.createElement('b'), { textContent: songsOf(n * shop.songs) }), Object.assign(document.createElement('span'), { textContent: money(n * shop.price) }));
      label.append(radio, text);
      return label;
    }));
    if (!ui.packs.querySelector(':checked')) ui.packs.querySelector('input').checked = true;
    turnTo(choosing);
  };

  /** The QR code of the order. */
  const pay = async () => {
    const { bank, account: number, contact = '' } = shop;
    const [picture, paid] = await Promise.all([qrPicture(vietQr({ bank, account: number, price: order.price, message: order.code })), account.service.paid()]);
    again = isSent();
    file = new File([picture], `Noctave ${order.code}.png`, { type: 'image/png' });
    URL.revokeObjectURL(ui.qr.src);
    ui.qr.src = URL.createObjectURL(file);
    ui.bank.textContent = bankName(bank);
    ui.account.textContent = number;
    ui.price.textContent = money(order.price);
    ui.code.textContent = order.code;
    ui.contact.hidden = !contact;
    ui.contact.textContent = `Questions? ${contact}`;
    arranged();
    turnTo(paying);
    wait(paid);
  };
  const arranged = () => {
    ui.scan.hidden = isThanks();
    ui.sent.hidden = isSent();
    ui.auto.hidden = !shop?.auto || isThanks();
    ui.sent.textContent = shop?.auto ? 'I have paid, but no songs came' : 'I have paid';
    ui.sent.className = shop?.auto ? 'ac-link' : 'btn primary';
    ui.back.textContent = isThanks() ? 'Show the QR code again' : isSent() ? 'Back' : 'Change the number of songs';
    ui.back.hidden = ui.unpaid.hidden = !on();
    ui.unpaid.hidden ||= !isThanks();
    draw();
  };

  const stop = () => {
    clearInterval(looking);
    looking = 0;
  };
  /** The songs are there. @param {number} now how many this person has paid for */
  const arrived = async (now) => {
    stop();
    await account.recount();
    order = { ...order, state: 'paid' };
    if (ui.now.hidden) return draw();
    turnTo(null);
    say(`${songsOf(now - had)} arrived. Have fun!`);
  };
  /**
   * Look now and then whether the songs are there, also when the window was closed.
   * @param {number} before how many songs this person had paid for until now
   */
  const wait = (before) => {
    stop();
    had = before;
    let n = 0;
    const mine = setInterval(async () => {
      if (++n > LOOKS) {
        stop();
        ui.auto.hidden = true;
        return ui.now.hidden || say('Still waiting? Load the page again to see whether your songs are there.');
      }
      if (document.visibilityState !== 'visible') return;
      const now = await account.service.paid().catch(() => before);
      if (now > before && mine === looking) await arrived(now);
    }, shop?.auto ? LOOK_AGAIN.byItself : LOOK_AGAIN.byHand);
    looking = mine;
  };

  ui.open.addEventListener('click', () => {
    if (elsewhere()) return location.assign(elsewhere());
    if (isSent() || isOpen()) withService(pay);
    else choose();
  });
  ui.choose.addEventListener('submit', (e) => {
    e.preventDefault();
    const songs = Number(ui.packs.querySelector(':checked').value);
    withService(async (service) => {
      shop = (await service.shop()) ?? shop; // the price may have changed
      order = await service.ask({ songs, price: (songs / shop.songs) * shop.price });
      await pay();
    });
  });
  const claim = async () => {
    let now = 0;
    await withService(async (service) => {
      now = await service.paid();
      if (now > had) return; // they came a moment ago: nobody has to look for them
      order = await service.ask(order, 'sent');
      again = false;
      arranged();
      turnTo(paying);
    });
    if (now > had) await arrived(now);
  };
  ui.sent.addEventListener('click', claim);
  ui.claim.addEventListener('click', claim);
  ui.back.addEventListener('click', () => {
    if (!isSent()) return choose();
    if (isThanks()) return withService(pay); // the admin goes on looking for the money
    again = false;
    arranged();
    turnTo(paying);
  });
  ui.unpaid.addEventListener('click', choose); // the next order takes the place of this one
  ui.save.addEventListener('click', async () => {
    // On a phone the picture has to get to the photos, where the bank app finds it: that is behind "Share".
    if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try {
        return await navigator.share({ files: [file] });
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = ui.qr.src;
    a.download = file.name;
    a.click();
  });
  return {
    look,
    draw,
    /** Whether songs can be bought. */
    get on() {
      return on();
    },
    /** Whether it is known that nothing is for sale. */
    get closed() {
      return asked && !on() && !elsewhere();
    },
    /** Someone else is here now. */
    forget() {
      shop = order = null;
      asked = false;
      stop();
      draw();
    },
  };
}

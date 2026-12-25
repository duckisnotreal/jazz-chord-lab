// Buying songs, inside the login window: how many, the QR code for the bank
// app, and the wait until the money has been seen.
import { bankName, money, vietQr } from '../account/pay.js';
import { qrPicture } from './qr.js';

const PACKS = [1, 2, 5, 10]; // of the smallest number of songs that is for sale
const LOOK_AGAIN = { byItself: 4000, byHand: 15_000 }; // ms between two looks whether the songs are there
const LOOKS = 450; // half an hour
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
  };
  let shop = null;
  let order = null;
  let file = null; // the QR code as a picture
  let looking = 0;
  const isWaiting = () => order?.state === 'sent';

  const choosing = { el: ui.choose, title: () => 'Buy songs', lead: () => '' };
  const paying = {
    el: ui.now,
    title: () => (isWaiting() ? 'Thank you' : `Pay ${money(order.price)}`),
    lead: () => (isWaiting() ? 'We look for your payment by hand now. Your songs appear here once it is found, usually on the same day.' : `${songsOf(order.songs)}. Scan the code with your bank app.`),
  };

  const draw = () => {
    ui.open.hidden = !shop?.on;
    ui.wait.hidden = !isWaiting();
    if (isWaiting()) ui.wait.textContent = `We are looking for your payment of ${money(order.price)}.`;
  };
  /** What is for sale, and whether this person has ordered. Asked when the window opens. */
  const look = async () => {
    const { service, state } = account;
    if (!service || state.phase !== 'in' || state.admin) return;
    try {
      let paid;
      [shop, order, paid] = await Promise.all([service.shop(), service.order(), service.paid()]);
      // A phone forgets this page while someone is in the bank app: go on waiting.
      if (order && order.state !== 'paid' && !looking) wait(paid);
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

  const pay = async () => {
    const { bank, account: number, contact = '' } = shop;
    const [picture, paid] = await Promise.all([qrPicture(vietQr({ bank, account: number, price: order.price, message: order.code })), account.service.paid()]);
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
    ui.scan.hidden = ui.sent.hidden = isWaiting();
    ui.auto.hidden = !shop.auto || isWaiting();
    ui.sent.textContent = shop.auto ? 'I have paid, but no songs came' : 'I have paid';
    ui.sent.className = shop.auto ? 'ac-link' : 'btn primary';
    ui.back.textContent = isWaiting() ? 'Show the QR code again' : 'Change the number of songs';
    draw();
  };

  const stop = () => {
    clearInterval(looking);
    looking = 0;
  };
  /**
   * Look now and then whether the songs are there, also when the window was closed.
   * @param {number} before how many songs this person had paid for until now
   */
  const wait = (before) => {
    stop();
    let n = 0;
    const mine = setInterval(async () => {
      if (++n > LOOKS) return stop();
      if (document.visibilityState !== 'visible') return;
      const now = await account.service.paid().catch(() => before);
      if (now <= before || mine !== looking) return;
      stop();
      await account.recount();
      order = { ...order, state: 'paid' };
      if (ui.now.hidden) return draw();
      turnTo(null);
      say(`${songsOf(now - before)} arrived. Have fun!`);
    }, shop.auto ? LOOK_AGAIN.byItself : LOOK_AGAIN.byHand);
    looking = mine;
  };

  ui.open.addEventListener('click', () => (isWaiting() ? withService(pay) : choose()));
  ui.choose.addEventListener('submit', (e) => {
    e.preventDefault();
    const songs = Number(ui.packs.querySelector(':checked').value);
    withService(async (service) => {
      shop = (await service.shop()) ?? shop; // the price may have changed
      order = await service.ask({ songs, price: (songs / shop.songs) * shop.price });
      await pay();
    });
  });
  ui.sent.addEventListener('click', () => withService(async (service) => {
    order = await service.ask(order, 'sent');
    arranged();
    turnTo(paying);
  }));
  ui.back.addEventListener('click', () => {
    if (!isWaiting()) return choose();
    withService(async (service) => {
      order = await service.ask(order);
      await pay();
    });
  });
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
      return Boolean(shop?.on);
    },
    /** Someone else is here now. */
    forget() {
      shop = order = null;
      stop();
      draw();
    },
  };
}

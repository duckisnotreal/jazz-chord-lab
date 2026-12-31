// The login window, the button in the header and the line that says how many
// free songs are left.
import { FREE_SONGS } from '../account/limits.js';
import { within } from '../hear/download.js';
import { currentLanguage } from '../i18n.js';
import { initAdmin } from './admin.js';
import { initBuy } from './buy.js';
import { initGift } from './gift.js';
import { initShop } from './shop.js';

const LOOK_AGAIN = 4000; // ms between two looks whether the address was confirmed
const LOOKS = 150;
const COPIED = 1500; // ms
const ANSWER = 20_000; // ms; no answer after this is a lost line
/** Pages inside other apps, where Google refuses to log anyone in. */
const INSIDE_APP = /FBAN|FBAV|FB_IAB|Instagram|Zalo|Line\/|musical_ly|TikTok|MicroMessenger/i;

const WRONG = 'Wrong email or password. If you used Google before, press Continue with Google.';
const PROBLEMS = {
  'auth/invalid-credential': WRONG,
  'auth/wrong-password': WRONG,
  'auth/user-not-found': WRONG,
  'auth/invalid-email': "That doesn't look like an email address.",
  'auth/missing-email': "That doesn't look like an email address.",
  'auth/missing-password': 'Type a password.',
  'auth/weak-password': 'Use at least 6 characters for the password.',
  'auth/password-does-not-meet-requirements': 'This password is too simple. Use a longer one.',
  'auth/email-already-in-use': 'This email already has an account. Log in instead.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes.',
  'auth/network-request-failed': "Can't reach the login service. Check your connection.",
  'auth/popup-blocked': 'The Google window did not open. Press the button again, or use your email.',
  'auth/user-disabled': 'This account is closed.',
  'auth/popup-closed-by-user': '',
  'auth/cancelled-popup-request': '',
  'permission-denied': 'The server refused this. Its rules may be older than this page.',
  unavailable: "Can't reach the login service. Check your connection.",
  unknown: "Can't reach the login service. Check your connection.", // what the database says without a line
  changed: 'This order has just changed. Look at it again.',
};
const problem = (err) => PROBLEMS[err?.code] ?? "That didn't work. Try again, or log in the other way.";

const USED_UP = {
  person: `You made ${FREE_SONGS} sheets with this account.`,
  device: `This device has used its ${FREE_SONGS} free songs, with this or another account.`,
  network: 'Many free songs were made from your network this month. Try again on another network, or next month.',
  '': 'The login service refused this song. Log out, log in again and try once more.',
};
/** How many songs are left: free ones, and some that were paid for. */
const songs = (free, bought) => {
  if (free && bought) return `${free} free and ${bought} paid songs left`;
  if (bought) return bought === 1 ? '1 paid song left' : `${bought} paid songs left`;
  return free === 1 ? '1 free song left' : free ? `${free} free songs left` : 'No free songs left';
};

/**
 * @param {(id:string)=>any} $
 * @param {ReturnType<import('../account/account.js').createAccount>} account
 * @returns {typeof import('../account/account.js').OPEN} for the tab that makes the sheets
 */
export function initAccount($, account) {
  const ui = {
    open: $('ac-open'), left: $('ac-left'), box: $('ac-dialog'), close: $('ac-close'), title: $('ac-title'), lead: $('ac-lead'), more: $('ac-more'), note: $('ac-note'),
    enter: $('ac-enter'), google: $('ac-google'), inside: $('ac-inside'), form: $('ac-form'), email: $('ac-email'), password: $('ac-password'),
    submit: $('ac-submit'), change: $('ac-switch'), forgot: $('ac-forgot'),
    confirm: $('ac-confirm'), confirmed: $('ac-confirmed'), resend: $('ac-resend'), other: $('ac-other'),
    in: $('ac-in'), leave: $('ac-leave'), waiting: $('ac-waiting'), privacy: $('ac-privacy'), shop: $('ac-shop'), gift: $('ac-gift'), presents: $('gift'), panel: $('ac-admin'), numbers: $('admin'), choose: $('pay-choose'), pay: $('pay-now'), payments: $('shop'),
  };
  let isNew = false; // a new account, not a login
  let refused = false; // a song was refused just now
  let entering = false; // the window is open to log in
  let early = false; // it was opened while the page still asked who this is
  let next = null; // what to go on with once someone is logged in
  let pressed = false; // a press began beside the window
  let unsent = false; // the mail with the link did not go out
  let looking = 0;
  /** What the window shows instead of the account: buying, or the payments. @type {{el:HTMLElement, title:()=>string, lead:()=>string}|null} */
  let view = null;

  const say = (text, isProblem = false) => {
    ui.note.textContent = text;
    ui.note.hidden = !text;
    ui.note.classList.toggle('problem', isProblem);
    if (text) ui.note.scrollIntoView({ block: 'nearest' }); // below the edge of a small phone
  };

  const draw = (state) => {
    const { phase, email, admin, left, limit, bought } = state;
    const isIn = phase === 'in';
    if (!isIn) view = null;
    ui.open.toggleAttribute('data-waits', phase === 'loading' && !email);
    ui.open.textContent = isIn ? email[0]?.toUpperCase() ?? '?' : 'Log in';
    ui.open.classList.toggle('ac-me', isIn);
    if (isIn) ui.open.setAttribute('aria-label', 'Your account');
    else ui.open.removeAttribute('aria-label');
    ui.open.translate = !isIn;

    ui.left.textContent = isIn ? (admin ? '\u00a0' : songs(left, bought))
      : phase === 'out' ? `Log in first. ${FREE_SONGS} songs are free.`
        : phase === 'unconfirmed' ? 'Confirm your email to start.'
          : phase === 'lost' ? "Can't reach the login service." : '\u00a0';

    if (!ui.box.open) return;
    const unconfirmed = phase === 'unconfirmed';
    const busy = phase === 'loading' && Boolean(email);
    ui.enter.hidden = isIn || unconfirmed || busy;
    ui.confirm.hidden = !unconfirmed;
    ui.in.hidden = !isIn || Boolean(view);
    for (const part of [ui.choose, ui.pay, ui.payments, ui.presents, ui.numbers]) part.hidden = part !== view?.el;
    ui.shop.hidden = ui.gift.hidden = ui.panel.hidden = !admin;
    ui.privacy.hidden = Boolean(view);
    if (view) {
      ui.title.textContent = view.title();
      ui.lead.textContent = view.lead();
      ui.lead.hidden = !ui.lead.textContent;
      ui.more.hidden = ui.waiting.hidden = true;
      return;
    }
    buy.draw();
    ui.lead.hidden = false;
    const none = isIn && !admin && ((!left && !bought) || refused);
    ui.title.textContent = none ? 'No free songs left' : isIn ? 'Your account' : unconfirmed ? 'Check your mail' : isNew ? 'Create your account' : 'Log in to make your sheet';
    if (isIn) ui.lead.textContent = none ? USED_UP[limit] : admin ? 'You can make as many sheets as you like.' : songs(left, bought);
    else if (unconfirmed && unsent) ui.lead.textContent = `The link to ${email} could not be sent. Wait a few minutes, then press "Send it again".`;
    else if (unconfirmed) ui.lead.textContent = `We sent a link to ${email}. Open it, then come back here. If it is not there, look in the spam folder.`;
    else ui.lead.textContent = busy ? 'One moment' : `${FREE_SONGS} songs are free.`;
    ui.more.hidden = !none || !buy.closed;
    ui.submit.textContent = isNew ? 'Create account' : 'Log in';
    ui.change.textContent = isNew ? 'I have an account' : 'Create an account';
    ui.forgot.hidden = isNew;
    ui.password.autocomplete = isNew ? 'new-password' : 'current-password';
    // The button that was pressed is gone: go on from the new title, which a screen reader then reads.
    if (document.activeElement === document.body || document.activeElement.closest('[hidden]')) ui.title.focus();
  };

  /** While the window waits for the mail: look now and then whether the link was opened. */
  const look = () => {
    clearInterval(looking);
    let n = 0;
    looking = setInterval(() => {
      if (!ui.box.open || account.state.phase !== 'unconfirmed' || ++n > LOOKS) return clearInterval(looking);
      if (document.visibilityState === 'visible') account.again();
    }, LOOK_AGAIN);
  };

  const show = () => {
    say('');
    if (!ui.box.open) ui.box.showModal();
    const app = INSIDE_APP.test(navigator.userAgent);
    ui.google.hidden = app;
    ui.inside.hidden = !app;
    entering = account.state.phase !== 'in';
    early = account.state.phase === 'loading';
    draw(account.state);
    if (entering && !app) account.service?.prepare();
    if (account.state.phase === 'unconfirmed') look();
    if (!entering) lookForMore();
    // The line may be back, and this may be another network by now.
    if (account.state.phase === 'lost' || (account.state.limit === 'network' && !refused)) account.again();
  };
  ui.box.addEventListener('close', () => {
    clearInterval(looking);
    next = null;
    refused = false;
    view = null;
    ui.password.value = '';
  });

  /** What is on the button of the admin and the buyer, asked when the window opens. */
  const lookForMore = () => (account.state.admin ? shop.look() : Promise.all([buy.look(), account.recount()]).then(() => draw(account.state)));

  /** Show one of the other pages of the window, or the account again. */
  const turnTo = (to) => {
    if (!ui.box.open) return; // closed meanwhile
    say('');
    view = to;
    draw(account.state);
    if (!to) lookForMore();
    ui.box.scrollTop = 0;
    ui.title.focus();
  };

  /** Do something with the login service, one thing at a time, and say what went wrong. patience: ms, 0 = no end. */
  const withService = async (work, done = '', patience = 0) => {
    if (ui.box.classList.contains('busy')) return false; // Enter pressed twice
    say('');
    ui.box.classList.add('busy');
    try {
      if (!account.service) await account.again();
      if (!account.service) throw Object.assign(new Error('no service'), { code: 'auth/network-request-failed' });
      account.service.speak(currentLanguage());
      const doing = work(account.service).then(() => true);
      if (!(await (patience ? within(doing, patience) : doing))) throw Object.assign(new Error('No answer'), { code: 'unavailable' });
      say(done);
      return true;
    } catch (err) {
      say(problem(err), true);
      return false;
    } finally {
      ui.box.classList.remove('busy');
    }
  };

  /** The same for what sends the mail with the link. */
  const withMail = async (work, done) => {
    unsent = false;
    unsent = !(await withService(work, done)) && account.state.phase === 'unconfirmed';
    draw(account.state);
  };

  const parts = { turnTo, redraw: () => draw(account.state), withService: (work, done) => withService(work, done, ANSWER), say };
  const buy = initBuy($, account, parts);
  const shop = initShop($, account, parts);
  initAdmin($, account, parts, initGift($, account, parts));
  for (const button of ui.box.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', async () => {
      const from = $(button.dataset.copy);
      const text = from.textContent;
      try {
        await navigator.clipboard.writeText(/₫$/.test(text) ? text.replace(/\D/g, '') : text);
      } catch { // some pages inside other apps may not: mark it, to copy it by hand
        return getSelection().selectAllChildren(from);
      }
      button.textContent = 'Copied';
      setTimeout(() => (button.textContent = 'Copy'), COPIED);
    });
  }

  let who = '';
  let wasIn = false;
  account.watch((state) => {
    if (state.email !== who) {
      who = state.email;
      buy.forget();
    }
    if (state.phase === 'in' && !wasIn && state.admin) shop.look();
    else if (state.phase === 'in' && !wasIn && !state.left) buy.look();
    wasIn = state.phase === 'in';
    draw(state);
    if (!ui.box.open) return;
    if (state.phase === 'unconfirmed') look();
    if (state.phase === 'out') entering = true;
    if (state.phase !== 'loading' && state.phase !== 'in') early = false;
    // Without free songs too, if there is something to go on with: a song that has a sheet already is free.
    // Someone who was logged in all along wanted to see the account: then it stays open.
    if (state.phase === 'in' && entering && (next || (!early && (state.admin || state.left || state.bought)))) {
      const go = next;
      ui.box.close();
      go?.();
    } else if (state.phase === 'in' && entering) {
      entering = false; // the account, and whether songs can be bought
      lookForMore();
    }
  });

  ui.open.addEventListener('click', show);
  ui.close.addEventListener('click', () => ui.box.close());
  // A press beside the window closes it. Its own empty places are the dialog too, and so is where a selection ends.
  const beside = (e) => {
    const box = ui.box.getBoundingClientRect();
    return e.target === ui.box && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
  };
  ui.box.addEventListener('pointerdown', (e) => { pressed = beside(e); });
  ui.box.addEventListener('click', (e) => pressed && beside(e) && ui.box.close());
  ui.google.addEventListener('click', () => withService((s) => s.google()));
  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const [email, password] = [ui.email.value.trim(), ui.password.value];
    if (isNew) withMail((s) => s.create(email, password));
    else withService((s) => s.enter(email, password));
  });
  ui.change.addEventListener('click', () => {
    isNew = !isNew;
    say('');
    draw(account.state);
  });
  ui.forgot.addEventListener('click', () => {
    const email = ui.email.value.trim();
    if (!email) {
      say('Type your email first.', true);
      return ui.email.focus();
    }
    withService((s) => s.forgot(email), 'If this email has an account, a link to set a new password is on its way.');
  });
  ui.confirmed.addEventListener('click', async () => {
    await withService(() => account.again());
    if (account.state.phase === 'unconfirmed') say('The link was not opened yet.', true);
  });
  ui.resend.addEventListener('click', () => withMail((s) => s.sendLink(), 'A new link is on its way.'));
  ui.other.addEventListener('click', () => withService((s) => s.leave()));
  ui.leave.addEventListener('click', () => withService((s) => s.leave()).then((ok) => ok && ui.box.close()));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ui.box.open && account.state.phase === 'unconfirmed') account.again();
  });

  return {
    on: true,
    /** Whether a song may start now. If someone has to log in first, the window opens; `then` goes on after that. */
    mayStart(then) {
      const { phase, admin, left, bought } = account.state;
      if (phase === 'loading' || phase === 'lost') return true; // take() will know
      if (phase === 'in' && (admin || left || bought || then)) return true; // a song that has a sheet already is free: see may()
      show();
      next = then ?? null;
      return false;
    },
    async may(song, then) {
      const ok = await account.may(song);
      if (!ok) {
        show();
        next = then ?? null;
      }
      return ok;
    },
    async take(song, then) {
      const answer = await account.take(song);
      if (answer === 'no') {
        refused = account.state.phase === 'in';
        show();
        next = then ?? null;
      }
      return answer;
    },
  };
}

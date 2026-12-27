// "Learn this piece": short parts, one hand or both, slowly and then faster, or key by key. The controls are in the bar at the
// bottom of the page with a keyboard of their own, so that the sheet and the keys are seen together.
import { piano } from '../audio/piano.js';
import { noteName } from '../music/theory.js';
import { learnedOf } from '../practice/learned.js';
import { canConnect, connectPiano } from '../practice/midi-in.js';
import { createWaiter, handsOf, partsOf, roundOf, stepsOf } from '../practice/parts.js';
import { createPracticePlayer } from '../practice/practice-player.js';
import { createKeyboard } from './keyboard.js';

const FASTER = 0.05; // each round
const WRONG = 500; // ms that a wrong key is shown
const SOUND = 1.2; // s

/**
 * @param {(id:string)=>any} $ finds an element of the page
 * @param {{stage:()=>any, pause:()=>void, mark:(bar:number|null, follow?:boolean|'bring')=>void}} on stage: the piano of the page, see
 *   createSheetPlayer; pause: stop what plays; mark: show a bar on the sheet
 */
export function createPractice($, { stage, pause, mark }) {
  const ui = {
    opens: [$('tx-learn-open'), $('tx-learn-bar')], box: $('tx-learn'), parts: $('tx-learn-parts'), say: $('tx-learn-say'), keys: $('tx-learn-keys'), hands: $('tx-learn-hands'), size: $('tx-learn-size'),
    speed: $('tx-learn-speed'), faster: $('tx-learn-faster'), click: $('tx-learn-click'), play: $('tx-learn-play'), next: $('tx-learn-next'), known: $('tx-learn-known'),
    connect: $('tx-learn-connect'), close: $('tx-learn-close'), share: $('tx-learn-share'),
  };
  let sheet = null;
  let piece = '';
  let learned = null;
  let parts = [];
  let at = 0; // which part
  let keyboard = null;
  let waiter = null; // step by step
  let connected = false; // a digital piano tells which keys are pressed
  let speed = 1; // of this round

  const isOn = () => !ui.box.hidden;
  const chosen = (name) => ui.box.querySelector(`input[name="${name}"]:checked`).value;
  const hands = () => (ui.hands.hidden ? 'both' : chosen('tx-learn-hand'));
  const bySteps = () => chosen('tx-learn-how') === 'steps';
  const barAt = (t) => Math.max(0, sheet.bars.findLastIndex((b) => b <= t + 0.03));
  const percent = (x) => `${Math.round(x * 100)}%`;

  const player = createPracticePlayer(stage, {
    onTime(t) {
      if (t === null) return keyboard.clear();
      const part = parts[at];
      mark(Math.min(part.to - 1, barAt(t)), true);
      const which = hands();
      keyboard.highlight(sheet.notes.filter((x) => x.start <= t && t < x.end && (which === 'both' || (x.cls === 'lh') === (which === 'left'))));
    },
    onRound(k) {
      ui.say.textContent = `Round ${k + 1}, speed ${percent(speed)}`;
    },
  });

  const showPart = () => {
    const part = parts[at];
    for (const [i, button] of [...ui.parts.children].entries()) {
      button.classList.toggle('known', learned.has(parts[i]));
      if (i === at) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    const now = ui.parts.children[at];
    ui.parts.scrollTo({ left: now.offsetLeft - (ui.parts.clientWidth - now.offsetWidth) / 2 });
    ui.known.checked = learned.has(part);
    ui.share.textContent = `${percent(learned.share)} learned`;
    mark(part.from, 'bring');
  };
  const barsOf = ({ from, to }) => (to - from === 1 ? `Bar ${from + 1}` : `Bars ${from + 1} to ${to}`);
  const invite = () => {
    ui.say.textContent = `${barsOf(parts[at])}. Press Start and play along.`;
  };

  const showStep = () => {
    const { step } = waiter;
    if (!step) {
      ui.say.textContent = connected && !waiter.wrong ? 'Well done: no wrong key in this part!' : 'That was the whole part. Once more?';
      keyboard.clear();
      return;
    }
    mark(barAt(step.at), true);
    keyboard.highlight(step.keys);
    ui.say.textContent = `Keys: ${step.keys.map((k) => noteName(k.midi)).join(' ')}`;
  };
  const beginSteps = () => {
    waiter = createWaiter(stepsOf(sheet, parts[at], hands()));
    if (waiter.step) return showStep();
    ui.say.textContent = 'This hand has nothing to play here.';
    keyboard.clear();
  };
  const press = (midi) => {
    if (!isOn() || !waiter) return;
    if (!waiter.step) return beginSteps();
    const { step } = waiter;
    const what = waiter.press(midi);
    if (what === 'next') return showStep();
    // The keys that are still missing, and for a moment the wrong one.
    const missing = new Set(waiter.missing);
    const rest = step.keys.map((k) => ({ ...k, amp: missing.has(k.midi) ? 1 : 0.35 }));
    keyboard.highlight(what === 'wrong' ? [...rest, { midi, cls: 'extra' }] : rest);
    if (what === 'wrong') setTimeout(() => waiter?.step === step && keyboard.highlight(rest), WRONG);
  };
  /** Without a digital piano: hear these keys, and on to the next. Inside a tap. */
  const goOn = () => {
    if (!waiter.step) return beginSteps();
    piano.playChord(waiter.step.keys.map((k) => k.midi), SOUND);
    waiter.skip();
    showStep();
  };

  const halt = () => {
    player.stop();
    ui.play.textContent = 'Start';
    ui.play.dataset.on = 'false';
  };
  /** Something else was chosen: everything from the beginning of the part. */
  const settle = () => {
    const playing = ui.play.dataset.on === 'true';
    halt();
    waiter = null;
    const steps = bySteps();
    ui.box.dataset.how = steps ? 'steps' : 'play';
    showPart();
    keyboard.clear();
    if (steps) beginSteps();
    else if (playing) start();
    else invite();
  };
  const start = () => {
    const part = parts[at];
    const which = hands();
    const from = Number(ui.speed.value) / 100;
    speed = from;
    ui.play.textContent = 'Stop';
    ui.play.dataset.on = 'true';
    player.start((k) => {
      speed = ui.faster.checked ? Math.max(from, Math.min(1, from + k * FASTER)) : Number(ui.speed.value) / 100;
      return { round: roundOf(sheet, part, { hands: which, speed }), start: part.start, speed, perBar: sheet.perBar, click: ui.click.checked };
    });
  };

  /** Cut the piece into parts, and stay at this bar. */
  const cut = (bar) => {
    parts = partsOf(sheet, Number(ui.size.value) || Infinity);
    at = Math.max(0, parts.findIndex((p) => bar < p.to));
    ui.parts.replaceChildren(...parts.map((part, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = String(i + 1);
      button.setAttribute('aria-label', `Part ${i + 1}: ${barsOf(part)}`);
      button.addEventListener('click', () => {
        at = i;
        settle();
      });
      return button;
    }));
  };
  const toggle = (on) => {
    if (on) pause();
    halt();
    waiter = null;
    ui.box.hidden = !on;
    ui.box.parentElement.classList.toggle('learning', on);
    for (const open of ui.opens) open.setAttribute('aria-expanded', String(on));
    if (!on) return mark(null);
    const both = handsOf(sheet);
    ui.hands.hidden = !(both.left && both.right);
    const midis = sheet.notes.map((x) => x.midi);
    // Whole octaves around all that is played: fewer keys are larger keys.
    keyboard = createKeyboard(ui.keys, { low: Math.max(21, 12 * Math.floor(Math.min(...midis) / 12)), high: Math.min(108, 12 * Math.floor(Math.max(...midis) / 12) + 12), onTap: (midi) => bySteps() && press(midi) });
    cut(0);
    // Go on where something is left to learn.
    at = Math.max(0, parts.findIndex((p) => !learned.has(p)));
    settle();
  };

  let opened = ui.opens[0]; // the button that was pressed
  for (const open of ui.opens) {
    open.addEventListener('click', () => {
      opened = open;
      toggle(!isOn());
    });
  }
  const close = () => {
    toggle(false);
    opened.focus({ preventScroll: true });
  };
  ui.close.addEventListener('click', close);
  ui.play.addEventListener('click', () => {
    if (ui.play.dataset.on !== 'true') return start();
    halt();
    keyboard.clear();
    invite();
  });
  ui.next.addEventListener('click', goOn);
  ui.box.addEventListener('change', (e) => {
    if (e.target === ui.known) {
      learned.set(parts[at], ui.known.checked);
      if (ui.known.checked && at + 1 < parts.length) {
        at++;
        return settle();
      }
      return showPart();
    }
    if (e.target === ui.size) cut(parts[at].from);
    if (e.target === ui.click || e.target === ui.faster) return; // from the next round on
    settle();
  });
  ui.connect.hidden = !canConnect();
  ui.connect.addEventListener('click', async () => {
    try {
      await connectPiano({
        onPress: press,
        onPianos(names) {
          connected = names.length > 0;
          ui.connect.textContent = connected ? 'Piano connected' : 'Connect a digital piano';
          if (!connected && isOn()) ui.say.textContent = 'No piano found. Connect it with a USB cable and switch it on.';
          else if (waiter && isOn()) showStep();
        },
      });
    } catch {
      ui.say.textContent = 'The browser did not allow it. Allow MIDI for this page in the settings of the browser.';
    }
  });
  document.addEventListener('keydown', (e) => {
    if (!isOn() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') return close();
    if (e.repeat || e.target.closest?.('input, select, textarea, button')) return;
    if (e.key === ' ' || (e.key === 'ArrowRight' && bySteps())) {
      e.preventDefault();
      (bySteps() ? ui.next : ui.play).click();
    }
  });
  window.addEventListener('hashchange', () => isOn() && halt());

  return {
    get on() {
      return isOn();
    },
    /** A tap on a bar of the sheet. */
    goTo(bar) {
      at = Math.max(0, parts.findIndex((p) => bar < p.to));
      settle();
    },
    /** A new sheet. @param {import('../practice/parts.js').Sheet} next @param {string} name one version of one song */
    take(next, name) {
      const again = isOn() && name === piece && next.bars.length === sheet.bars.length;
      const bar = again ? parts[at].from : 0;
      sheet = next;
      piece = name;
      learned = learnedOf(piece, sheet.bars.length);
      for (const open of ui.opens) open.hidden = !sheet.notes.length;
      if (!isOn()) return;
      toggle(sheet.notes.length > 0);
      if (again) {
        cut(bar);
        settle();
      }
    },
    clear() {
      if (isOn()) toggle(false);
      for (const open of ui.opens) open.hidden = true;
      sheet = null;
    },
  };
}

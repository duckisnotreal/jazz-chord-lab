// "Learn this piece": short parts, and for each a way through it: one hand, the other, both slowly, both faster, and together with
// the part before. The notes fall onto the keys, or it waits key by key. The controls are in the bar at the bottom of the page
// with a keyboard of their own, so that the sheet and the keys are seen together.
import { createResampler } from '../audio/pcm-buffer.js';
import { piano } from '../audio/piano.js';
import { hearKeys, warmPocket } from '../hear/ears.js';
import { canUseMicrophone, describeMicFailure, openMicrophone } from '../input/capture.js';
import { noteName, prettySymbol } from '../music/theory.js';
import { learnedOf } from '../practice/learned.js';
import { canConnect, connectPiano } from '../practice/midi-in.js';
import { createFollower } from '../practice/by-ear.js';
import { comingKeys } from '../practice/fall.js';
import { EAR_SR, createKeyEar } from '../practice/key-ear.js';
import { createWaiter, handsIn, handsOf, partsOf, roundOf, stepsOf } from '../practice/parts.js';
import { joined, pathOf } from '../practice/path.js';
import { createPracticePlayer } from '../practice/practice-player.js';
import { createFall } from './fall.js';
import { createKeyboard } from './keyboard.js';
import { calm } from './motion.js';

const FASTER = 0.05; // each round
const WRONG = 500; // ms that a wrong key is shown
const SOUND = 1.2; // s
const HALL = 0.6; // s that the page's own sound may linger in the room
const CHUNK = 0.05; // s of the microphone at a time
const SOON = 1.4; // s before a key is needed that it comes into view
const GLIDE = 180; // ms from one step to the next
const SEEN = 1100; // ms that the page waits when a part has just been learned
const STEP_SPEED = 0.6; // how far the steps lie apart
const NAMES = { right: 'Right', left: 'Left', slowly: 'Together', faster: 'Faster', join: 'Join' };
const WHAT = { right: 'Right hand alone, slowly', left: 'Left hand alone, slowly', slowly: 'Both hands, slowly', faster: 'Both hands, faster', join: 'Together with the part before' };

/**
 * @param {(id:string)=>any} $ finds an element of the page
 * @param {{stage:()=>any, pause:()=>void, mark:(bar:number|null, follow?:boolean|'bring')=>void, light:(bars:number[], fresh?:number[])=>void}} on stage: the
 *   piano of the page, see createSheetPlayer; pause: stop what plays; mark: show a bar on the sheet; light: the bars that are learned
 */
export function createPractice($, { stage, pause, mark, light }) {
  const ui = {
    opens: [$('tx-learn-open'), $('tx-learn-bar')], box: $('tx-learn'), parts: $('tx-learn-parts'), say: $('tx-learn-say'), keys: $('tx-learn-keys'), hands: $('tx-learn-hands'), size: $('tx-learn-size'),
    speed: $('tx-learn-speed'), faster: $('tx-learn-faster'), click: $('tx-learn-click'), play: $('tx-learn-play'), next: $('tx-learn-next'), known: $('tx-learn-known'),
    path: $('tx-learn-path'), got: $('tx-learn-got'), hear: $('tx-learn-hear'), more: $('tx-learn-more'), ear: $('tx-learn-ear'), earWord: $('tx-learn-ear-word'), connect: $('tx-learn-connect'), close: $('tx-learn-close'), share: $('tx-learn-share'),
  };
  let sheet = null;
  let key; // of the piece: C sharp in D major, D flat in A flat major
  let piece = '';
  let learned = null;
  let parts = [];
  let at = 0; // which part
  let path = []; // the way through it
  let place = 0; // where on it; -1: hand or speed were chosen by hand
  let done = new Set(); // what was done of it
  let keyboard = null;
  let fall = null; // the notes above the keys
  let frame = 0;
  let glide = null; // key by key: {from, to, since}, s in the round
  let waiter = null; // step by step
  let connected = false; // a digital piano tells which keys are pressed
  let ear = null; // or the microphone: {key, stop}
  let speed = 1; // of this round

  const isOn = () => !ui.box.hidden;
  const chosen = (name) => ui.box.querySelector(`input[name="${name}"]:checked`).value;
  const hands = () => (ui.hands.hidden ? 'both' : chosen('tx-learn-hand'));
  const bySteps = () => chosen('tx-learn-how') === 'steps';
  const barAt = (t) => Math.max(0, sheet.bars.findLastIndex((b) => b <= t + 0.03));
  const percent = (x) => `${Math.round(x * 100)}%`;

  /** What is learned now: this part, or together with the one before. */
  const now = () => (path[place]?.join ? joined(parts[at - 1], parts[at]) : parts[at]);

  /** What is above the keys while nothing plays: how the part begins, or the steps that are waited for. */
  const resting = () => {
    const steps = bySteps();
    const round = roundOf(sheet, now(), { hands: hands(), speed: steps ? STEP_SPEED : Number(ui.speed.value) / 100 });
    let t = 0;
    if (steps && waiter) {
      const to = waiter.step ? Math.max(0, (waiter.step.at - now().start) / STEP_SPEED) : round.seconds;
      if (!glide || glide.to !== to) glide = { from: glide?.to ?? to, to, since: performance.now() };
      const far = calm() ? 1 : Math.min(1, (performance.now() - glide.since) / GLIDE);
      t = glide.from + (glide.to - glide.from) * (1 - (1 - far) ** 3);
    }
    return { t, rounds: [{ fall: round, from: 0 }], beat: 1, counting: false };
  };
  const paint = () => {
    cancelAnimationFrame(frame);
    if (!isOn() || !fall) return;
    const view = player.view ?? resting();
    fall.draw(view);
    if (player.playing) keyboard.bring(comingKeys(view.rounds, view.t, SOON));
    if (player.playing || fall.moving || (glide && performance.now() - glide.since < GLIDE)) frame = requestAnimationFrame(paint);
  };

  const player = createPracticePlayer(stage, {
    onTime(t) {
      if (t === null) return keyboard.clear();
      mark(Math.min(now().to - 1, barAt(t)), true);
      const which = hands();
      keyboard.highlight(sheet.notes.filter((x) => x.start <= t && t < x.end && (which === 'both' || (x.cls === 'lh') === (which === 'left'))));
    },
    onRound(k) {
      ui.say.textContent = `Round ${k + 1}, speed ${percent(speed)}`;
      if (k === 0) paint();
    },
  });

  let just = -1; // the stage that was done a moment ago
  let shown = null; // the learned bars that are lit on the sheet
  let turning = 0;
  const showPart = () => {
    const part = parts[at];
    const known = learned.bars;
    const fresh = shown ? known.filter((b) => !shown.includes(b)) : [];
    if (!shown || fresh.length || known.length !== shown.length) light((shown = known), fresh);
    for (const [i, button] of [...ui.parts.children].entries()) {
      button.classList.toggle('known', learned.has(parts[i]));
      if (i === at) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    const chip = ui.parts.children[at];
    ui.parts.scrollTo({ left: chip.offsetLeft - (ui.parts.clientWidth - chip.offsetWidth) / 2 });
    ui.known.checked = learned.has(part);
    ui.share.textContent = `${percent(learned.share)} learned`;
    ui.path.replaceChildren(...path.map(({ id }, i) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = NAMES[id];
      button.title = WHAT[id];
      const known = done.has(i) || learned.has(part);
      button.classList.toggle('known', known);
      button.setAttribute('aria-pressed', String(known));
      if (i === just) button.classList.add('just');
      if (i === place) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => {
        goTo(i);
        settle();
      });
      li.append(button);
      return li;
    }));
    just = -1;
    clearTimeout(turning);
    const turn = () => isOn() && mark(now().from, 'bring');
    if (fresh.length && !calm()) { // first one sees what one has learned
      mark(null);
      turning = setTimeout(turn, SEEN);
    } else turn();
  };
  /** One stage of the way: it chooses the hand and the speed. */
  const goTo = (i) => {
    place = i;
    const { hands: which, speed: slow } = path[i];
    ui.box.querySelector(`input[name="tx-learn-hand"][value="${which}"]`).checked = true;
    ui.speed.value = String(slow);
  };
  /** Another part, from the beginning of its way. */
  const open = (i) => {
    at = i;
    path = pathOf(handsIn(sheet, parts[at]), at > 0);
    done = new Set();
    goTo(0);
  };
  /** This can be played: on to what comes next. */
  const gotIt = () => {
    if (place >= 0) done.add((just = place));
    const next = path.findIndex((_, i) => !done.has(i));
    if (place >= 0 && next >= 0) {
      goTo(next);
      return settle();
    }
    just = -1;
    learned.set(parts[at], true);
    const left = parts.findIndex((p) => !learned.has(p));
    if (left >= 0) {
      open(left);
      return settle();
    }
    halt();
    showPart();
    ui.say.textContent = 'You can play the whole piece. Bravo!';
  };
  const barsOf = ({ from, to }) => (to - from === 1 ? `Bar ${from + 1}` : `Bars ${from + 1} to ${to}`);
  const invite = () => {
    ui.say.textContent = `${barsOf(now())}. Press Start and play along.`;
  };

  const showStep = () => {
    const { step } = waiter;
    paint();
    if (!step) {
      ui.say.textContent = (connected || ear) && !waiter.wrong ? 'Well done: no wrong key in this part!' : 'That was the whole part. Once more?';
      keyboard.clear();
      return;
    }
    mark(barAt(step.at), true);
    keyboard.highlight(step.keys);
    ui.say.textContent = `Keys: ${step.keys.map((k) => prettySymbol(noteName(k.midi, key))).join(' ')}`;
  };
  const beginSteps = () => {
    waiter = createWaiter(stepsOf(sheet, now(), hands()));
    glide = null;
    if (ear) follower.begin(ear.key.now());
    if (waiter.step) return showStep();
    ui.say.textContent = 'This hand has nothing to play here.';
    keyboard.clear();
  };
  const press = (midi) => {
    if (!isOn() || !waiter) return;
    if (!waiter.step) return beginSteps();
    const { step } = waiter;
    const what = waiter.press(midi);
    if (what === 'next') {
      fall.hit(step.keys);
      return showStep();
    }
    // The keys that are still missing, and for a moment the wrong one.
    const missing = new Set(waiter.missing);
    const rest = step.keys.map((k) => ({ ...k, amp: missing.has(k.midi) ? 1 : 0.35 }));
    keyboard.highlight(what === 'wrong' ? [...rest, { midi, cls: 'extra' }] : rest);
    if (what === 'wrong') setTimeout(() => waiter?.step === step && keyboard.highlight(rest), WRONG);
  };
  const follower = createFollower({ waiter: () => (isOn() && bySteps() ? waiter : null), press: (midi) => press(midi) });
  /** Without a digital piano: hear these keys, and on to the next. Inside a tap. */
  const goOn = () => {
    if (!waiter.step) return beginSteps();
    ear?.key.ignore(SOUND + HALL);
    piano.playChord(waiter.step.keys.map((k) => k.midi), SOUND);
    waiter.skip();
    if (ear) follower.begin(ear.key.now());
    showStep();
  };

  /** Off, on its way, or listening. @param {'off'|'coming'|'on'} state @param {string} word */
  const showEar = (state, word) => {
    ui.ear.dataset.state = state;
    ui.ear.setAttribute('aria-pressed', String(state !== 'off'));
    ui.earWord.textContent = word;
    ui.ear.style.removeProperty('--level');
  };
  let earRun = 0;
  const closeEar = () => {
    earRun++;
    ear?.stop();
    ear = null;
    showEar('off', 'Listen to me');
  };
  /** The microphone hears which keys are pressed. Inside a tap. */
  const openEar = async () => {
    const mine = ++earRun;
    showEar('coming', 'One moment');
    const hearing = createKeyEar({
      ask: hearKeys,
      onHeard: (strikes, t) => follower.take(strikes, t),
      onLevel: (level) => ui.ear.style.setProperty('--level', level.toFixed(2)),
    });
    let resampler = null;
    let ready = false;
    try {
      // The microphone first: Safari only opens it inside the tap.
      const mic = openMicrophone((chunk, sr) => {
        resampler ??= createResampler(sr, EAR_SR);
        const pcm = resampler.push(chunk);
        if (ready) hearing.push(pcm);
      }, { chunk: CHUNK });
      const model = warmPocket((f) => mine === earRun && f < 1 && showEar('coming', `Loading ${percent(f)}`)).then(() => null, () => 'model');
      const tap = await mic;
      const stop = () => {
        hearing.close();
        tap.stop();
      };
      if (mine !== earRun) return stop();
      ear = { key: hearing, stop };
      tap.ended.then(() => ear?.key === hearing && closeEar());
      if ((await model) === 'model') {
        closeEar();
        ui.say.textContent = "The ear for the keys didn't load. Try again, or go on with Next keys.";
        return;
      }
      if (mine !== earRun) return;
      ready = true;
      follower.begin(0);
      showEar('on', 'Listening');
      if (waiter?.step) showStep();
    } catch (err) {
      if (mine !== earRun) return;
      closeEar();
      ui.say.textContent = describeMicFailure(err);
    }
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
    if (!steps) closeEar(); // it would hear the page itself
    ui.hear.querySelector('[value="other"]').disabled = ui.hands.hidden || hands() === 'both';
    if (ui.hear.selectedOptions[0].disabled) ui.hear.value = 'mine';
    keys();
    showPart(); // when the panel is as high as it will be
    if (steps) beginSteps();
    else if (playing) start();
    else invite();
    paint();
  };
  /** The keys that this needs, in whole octaves: fewer keys are larger keys. */
  let range = '';
  const keys = () => {
    const midis = roundOf(sheet, now(), { hands: hands(), speed: 1 }).show.map((x) => x.midi);
    if (!midis.length) midis.push(60);
    const low = Math.max(21, 12 * Math.floor(Math.min(...midis) / 12));
    const high = Math.min(108, Math.max(low + 24, 12 * Math.floor(Math.max(...midis) / 12) + 12));
    keyboard?.clear();
    if (range === `${low} ${high}` && fall) return;
    range = `${low} ${high}`;
    fall?.close();
    keyboard = createKeyboard(ui.keys, { low, high, onTap: (midi) => bySteps() && press(midi) });
    fall = createFall(ui.keys, { low, high, nameOf: (midi) => prettySymbol(noteName(midi, key)).replace(/-?\d+$/, '') });
  };
  const start = () => {
    const part = now();
    const which = hands();
    const from = Number(ui.speed.value) / 100;
    const top = Math.max(from, (path[place]?.top ?? 100) / 100);
    speed = from;
    ui.more.open = false; // now the sheet and the keys count
    ui.play.textContent = 'Stop';
    ui.play.dataset.on = 'true';
    player.start((k) => {
      speed = ui.faster.checked ? Math.min(top, from + k * FASTER) : Number(ui.speed.value) / 100;
      const hear = ui.hear.value;
      return { round: roundOf(sheet, part, { hands: which, speed, hear }), start: part.start, speed, perBar: sheet.perBar, click: ui.click.checked || hear === 'beat' };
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
        open(i);
        settle();
      });
      return button;
    }));
    open(at);
  };
  const toggle = (on) => {
    if (on) pause();
    halt();
    waiter = null;
    ui.box.hidden = !on;
    ui.box.parentElement.classList.toggle('learning', on);
    for (const open of ui.opens) open.setAttribute('aria-expanded', String(on));
    shown = null;
    if (!on) {
      light([]);
      closeEar();
      cancelAnimationFrame(frame);
      return mark(null);
    }
    const both = handsOf(sheet);
    ui.hands.hidden = !(both.left && both.right);
    range = '';
    cut(0);
    // Go on where something is left to learn.
    open(Math.max(0, parts.findIndex((p) => !learned.has(p))));
    settle();
  };

  let opened = ui.opens[0]; // the button that was pressed
  for (const button of ui.opens) {
    button.addEventListener('click', () => {
      opened = button;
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
    paint();
  });
  ui.next.addEventListener('click', goOn);
  ui.got.addEventListener('click', gotIt);
  ui.box.addEventListener('change', (e) => {
    if (e.target === ui.known) {
      learned.set(parts[at], ui.known.checked);
      if (ui.known.checked && at + 1 < parts.length) {
        open(at + 1);
        return settle();
      }
      return showPart();
    }
    if (e.target === ui.size) cut(parts[at].from);
    if ([ui.click, ui.faster, ui.hear].includes(e.target)) return; // from the next round on
    if (e.target === ui.speed || e.target.name === 'tx-learn-hand') place = -1; // not the way, but as somebody likes
    settle();
  });
  ui.ear.hidden = !canUseMicrophone();
  ui.ear.addEventListener('click', () => (ui.ear.dataset.state === 'off' ? openEar() : closeEar()));
  closeEar();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && closeEar()); // nobody practises: the microphone is off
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
  window.addEventListener('hashchange', () => {
    if (!isOn()) return;
    halt();
    closeEar();
  });

  return {
    get on() {
      return isOn();
    },
    /** A tap on a bar of the sheet. */
    goTo(bar) {
      open(Math.max(0, parts.findIndex((p) => bar < p.to)));
      settle();
    },
    /** A new sheet. @param {import('../practice/parts.js').Sheet} next @param {string} name one version of one song @param {any} [inKey] */
    take(next, name, inKey) {
      key = inKey;
      const again = isOn() && name === piece && next.bars.length === sheet.bars.length;
      const bar = again ? parts[at].from : 0;
      sheet = next;
      piece = name;
      range = ''; // the names on the notes may be others now
      learned = learnedOf(piece, sheet.bars.length);
      shown = null;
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

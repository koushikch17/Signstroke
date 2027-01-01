import './style.css';
import type { Events } from '../../../contracts/ipc.ts';
import { LIMITS } from '../../../contracts/limits.ts';
import type { CaptureError, StopReason } from '../../../contracts/types.ts';
import { WORDS } from '../../../contracts/words.ts';
import { startCapture, type RunningCapture } from '../../capture/index.ts';
import { prepareHands, renewHands } from '../../capture/hands.ts';
import { facts } from '../../hands/index.ts';
import { root } from '../root.ts';
import { readAhead, stopReading } from './ahead.ts';
import { drawHands } from './outlines.ts';
import { createRuns } from './runs.ts';
import { view, type Model } from './view.ts';

interface Run { abort: AbortController; capture?: RunningCapture }
const CODES = Object.keys(WORDS.captureErrors) as CaptureError[];
const { signstroke } = window, runs = createRuns<Run>();
const quiet = (p: Promise<unknown>): void => { p.catch(() => { /* main is closing */ }); };

// The page. Built once; only text and hidden change.
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag); el.className = className; return el;
};
const pill = make('section', 'pill'), sign = make('span', 'sign'), hands = make('canvas', 'hands'), mirror = make('video', 'hands mirror');
const side = make('div', 'side'), text = make('p', 'text'), label = make('p', 'label'), detail = make('p', 'detail'), buttons = make('div', 'buttons');
hands.width = 288; hands.height = 216;
sign.ariaHidden = 'true'; hands.ariaHidden = 'true'; mirror.ariaHidden = 'true';
mirror.muted = true; mirror.playsInline = true; mirror.autoplay = true; mirror.disablePictureInPicture = true;
text.setAttribute('role', 'status'); text.ariaLive = 'polite';
side.append(text, label, detail, buttons); pill.append(sign, hands, mirror, side); root().append(pill);

const model: Model = { state: 'idle', trigger: LIMITS.defaultTrigger, sample: false, secondsLeft: null, timeLeft: null, framing: false };
let shown = '', offered = '', offeredAt = 0;
function render(): void {
  const v = view(model), key = JSON.stringify(v);
  if (key === shown) return; // frames arrive 8 times a second: do not make a screen reader repeat itself
  shown = key;
  const offer = v.actions.join(); if (offer !== offered) { offered = offer; offeredAt = performance.now(); }
  pill.dataset.sign = v.sign; pill.hidden = !v.text;
  if (text.textContent !== v.text) text.textContent = v.text;
  label.textContent = v.label; label.hidden = !v.label;
  detail.ariaLive = model.state === 'recording' ? 'polite' : 'off'; // a hint is read out, the English of a notice is not
  detail.textContent = v.detail; detail.hidden = !v.detail;
  buttons.hidden = !v.actions.length;
  buttons.replaceChildren(...v.actions.map(action => {
    const b = make('button', 'button');
    b.type = 'button'; b.textContent = WORDS.actions[action];
    b.addEventListener('click', e => {
      if (action !== 'cancel' && e.timeStamp - offeredAt < 600) return; // it was meant for what stood here before
      quiet(signstroke.call('notice:action', { action }));
    });
    return b;
  }));
}
let counting: ReturnType<typeof setInterval> | undefined;
function clearHints(): void { clearInterval(counting); Object.assign(model, { secondsLeft: null, timeLeft: null, framing: false }); }
function clearHands(): void { hands.hidden = true; drawHands(hands, null, false); mirror.hidden = true; mirror.srcObject = null; }
/** The last seconds before the longest recording ends. */
function countDown(): void {
  const end = performance.now() + (LIMITS.maxSec - LIMITS.warnSec) * 1000;
  const tick = (): void => { model.timeLeft = Math.max(1, Math.ceil((end - performance.now()) / 1000)); render(); };
  clearInterval(counting); tick(); counting = setInterval(tick, 200);
}

/** A new hand tracker for the next recording. Not at once: loading holds the page, and he may start again right away with the one we have. */
const REST_MS = 2000;
let resting: ReturnType<typeof setTimeout> | undefined;
function rest(): void { clearTimeout(resting); resting = setTimeout(() => { if (!runs.current()) void renewHands(); }, REST_MS); }

function drop(run: Run | undefined): void { run?.abort.abort(); run?.capture?.cancel(); }
function failed(id: number, error: unknown): void {
  const run = runs.get(id);
  if (!run) return; // cancelled or replaced: main already knows
  runs.end(id); drop(run); clearHands(); rest();
  const code = CODES.find(c => error instanceof Error && error.message === c) ?? 'bad_clip';
  quiet(signstroke.call('capture:failed', { id, code }));
}
async function deliver(id: number, reason: StopReason): Promise<void> {
  const run = runs.get(id);
  if (!run) return;
  if (!run.capture) return failed(id, new Error('no_signing')); // stopped before the camera was live: there is nothing to send
  clearHands();
  try {
    const clip = await run.capture.stop(reason), seen = run.capture.frames();
    if (!runs.get(id)) return;
    runs.end(id);
    quiet(signstroke.call('capture:done', { id, clip, facts: facts(seen, clip.durationSec, clip.cutAtEnd), frames: seen ?? [] }));
    readAhead(clip, (frames, last) => quiet(signstroke.call('capture:hands', { id, frames, last })));
    rest();
  } catch (e) { failed(id, e); }
}

async function start({ id, source }: Events['capture:start']): Promise<void> {
  const before = runs.current(), run: Run = { abort: new AbortController() };
  if (!runs.start(id, run)) return;
  stopReading(); drop(before); clearHints(); clearHands();
  // Main sends 'state' first, with its Cancel button. Keep that; only an older state is cleared.
  if (model.state !== 'preparing') Object.assign(model, { state: 'preparing', notice: undefined, label: undefined });
  model.sample = source.kind === 'sample';
  render();
  signstroke.call('settings:get', undefined).then(s => { model.trigger = s.trigger; render(); }, () => { /* keep the last one */ });
  const mine = (): boolean => runs.get(id) === run;
  try {
    const capture = await startCapture({
      source, signal: run.abort.signal,
      onLive: () => { if (mine()) quiet(signstroke.call('capture:live', { id })); },
      // Straight from the camera: the browser shows it by itself, also while the page is busy looking for hands.
      onStream: stream => { if (mine()) { mirror.srcObject = stream; mirror.hidden = false; } },
      onFrame: (frame, hint) => {
        if (!mine()) return;
        if (source.kind === 'sample') { hands.hidden = false; drawHands(hands, frame, false); }
        Object.assign(model, hint); render();
      },
      onAutoStop: reason => {
        if (!mine()) return;
        quiet(signstroke.call('capture:autostop', { id, reason }));
        void deliver(id, reason);
      },
      onFail: code => failed(id, new Error(code)),
      onNearLimit: () => { if (mine()) countDown(); },
    });
    if (mine()) run.capture = capture; else capture.cancel();
  } catch (e) { failed(id, e); }
}

signstroke.on('state', ({ state, notice, label: line }) => {
  if (state !== 'translating' && state !== 'recording') stopReading(); // a sample's clip can be delivered before main has said 'translating'
  if (state !== 'recording') { clearHints(); if (state !== 'preparing') clearHands(); }
  Object.assign(model, { state, notice, label: line });
  render();
});
signstroke.on('capture:start', e => { void start(e); });
signstroke.on('capture:stop', ({ id }) => { void deliver(id, 'key'); });
signstroke.on('capture:cancel', ({ id }) => { stopReading(); const run = runs.get(id); runs.end(id); drop(run); if (run) { clearHands(); rest(); } });
addEventListener('pagehide', () => { stopReading(); drop(runs.current()); });

clearHands(); render();
document.documentElement.dataset.ready = 'yes';
void prepareHands(); // nobody is waiting for the page yet

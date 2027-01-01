import type { Settings, Trigger, WelcomeProps } from '../../../contracts/types.ts';
import { WORDS } from '../../../contracts/words.ts';
import { checkCode, consentGiven, putIn, sentences, type JudgeState } from './logic.ts';

/** What WelcomeProps does not have yet. Without it there are no settings and nothing fills the practice box. */
export interface WelcomeExtras {
  /** null: not known, so no settings are shown. */
  settings: Settings | null;
  /** Answers with what main really saved. */
  onSettings(patch: Partial<Settings>): Promise<Settings>;
  /** Called when something else may have changed them, such as the tray. */
  readSettings(): Promise<Settings>;
  /** Hands over the function that fills the practice box. Returns how to stop. */
  onPractice(fill: (text: string) => void): () => void;
}

const W = WORDS.welcome;
const TRIGGERS: [Trigger, string][] = [['win', WORDS.tray.shortcutWin], ['space', WORDS.tray.shortcutSpace]];

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}
function button(className: string, text: string, press: () => void): HTMLButtonElement {
  const b = make('button', className, text); b.type = 'button';
  b.addEventListener('click', press);
  return b;
}

/** The whole screen. Focus starts on the heading, never on "I agree": Enter by habit must not give consent. Returns unmount. */
export function mountWelcome(root: HTMLElement, props: WelcomeProps, extras?: WelcomeExtras): () => void {
  let settings = extras?.settings ?? null, gone = false;
  const page = make('div', 'page'), heading = make('h1', '', W.heading); heading.tabIndex = -1;

  // ----- Consent -----
  const consent = make('section', 'card consent'), words = make('p', 'words'), choices = make('div', 'choices');
  // After "I agree" the window stays and says what comes next. A window that only closes looks like a crash.
  const ready = make('div', 'ready'), readyHeading = make('h2', '', W.readyHeading), readyWords = make('p'); readyHeading.tabIndex = -1; ready.append(readyHeading, readyWords, ...W.macSteps.map(s => make('p', '', s)));
  words.id = 'consent-words';
  words.append(...sentences(W.consent).map(s => make('span', '', s)));
  consent.append(ready, words, choices);
  const agree = button('main', W.agree, () => { void save({ consentAt: new Date().toISOString() }).then(() => { if (!gone && consentGiven(settings)) { readyHeading.focus({ preventScroll: true }); consent.scrollIntoView({ block: 'nearest' }); } }); }) /* main writes its own time */, notNow = button('', W.notNow, () => { props.onNotNow(); });
  agree.setAttribute('aria-describedby', words.id);
  const withdraw = button('', WORDS.tray.withdraw, () => { void save({ consentAt: null }).then(() => { if (!gone) heading.focus(); }); }); // its button is gone now
  const close = button('main', WORDS.review.close, () => { props.onNotNow(); });

  // ----- Samples and practice -----
  const samples = make('section', 'card samples'), list = make('div', 'list');
  for (const s of props.samples) {
    const b = button('sample', '', () => { props.onSample(s.id); });
    b.append(make('strong', '', W.samples[s.id]), ' ', make('span', '', W.intended(s.intendedEnglish))); // the space keeps the two apart for a screen reader
    list.append(b);
  }
  samples.append(make('h2', '', W.samplesHeading), make('p', 'note', props.samples.length ? W.samplesNote : W.noSamples), list);
  list.hidden = !props.samples.length;

  const practice = make('section', 'card practice'), label = make('label', 'title', W.practiceLabel), hint = make('p', 'note'), box = make('textarea');
  box.id = 'practice-box'; box.rows = 3; box.spellcheck = false; label.htmlFor = box.id; hint.id = 'practice-hint';
  box.setAttribute('aria-describedby', hint.id);
  box.addEventListener('input', () => { delete practice.dataset.filled; });
  practice.append(label, hint, box);
  /** The focus stays where it is. A border shows where the English went: nothing here makes a sound. */
  const fill = (text: string): void => {
    const next = putIn(box.value, box.selectionStart, box.selectionEnd, text);
    box.value = next.value; box.setSelectionRange(next.caret, next.caret);
    practice.dataset.filled = 'yes'; box.scrollTop = box.scrollHeight; practice.scrollIntoView({ block: 'nearest' });
  };

  // ----- Judge code -----
  const judge = make('details', 'card judge'), form = make('form'), codeLabel = make('label', '', W.judgeLabel), code = make('input'), use = make('button', '', W.judgeUse), answer = make('p', 'answer');
  code.id = 'judge-code'; code.type = 'text'; code.autocomplete = 'off'; code.spellcheck = false; codeLabel.htmlFor = code.id;
  use.type = 'submit'; answer.id = 'judge-answer'; answer.setAttribute('role', 'status'); code.setAttribute('aria-describedby', answer.id);
  let asking = false;
  const show = (s: JudgeState): void => {
    answer.dataset.state = s; answer.textContent = s === 'ok' ? W.judgeOk : s === 'bad' ? W.judgeBad : '';
    if (s === 'bad') code.setAttribute('aria-invalid', 'true'); else code.removeAttribute('aria-invalid');
    use.setAttribute('aria-disabled', String(s === 'busy')); // not disabled: that would throw the focus away
  };
  form.noValidate = true; // the browser's own hint is not in our words
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (asking) return;
    if (!code.value.trim()) { code.focus(); return; }
    asking = true; show('busy');
    void checkCode(code.value, props.onJudgeCode).then(s => {
      asking = false; if (gone || !s) return;
      show(s);
      if (s === 'ok') code.value = ''; else { code.focus(); code.select(); } // a right code does not stay on the screen
    });
  });
  code.addEventListener('input', () => { if (!asking) show('none'); });
  form.append(codeLabel, code, use); judge.append(make('summary', 'title', W.judgeQuestion), form, answer);

  // ----- Settings -----
  const options = make('section', 'card options'), keys = make('fieldset'), radios = new Map<Trigger, HTMLInputElement>();
  keys.append(make('legend', 'title', WORDS.tray.shortcut));
  const choice = (type: 'radio' | 'checkbox', text: string, change: (on: boolean) => void): [HTMLLabelElement, HTMLInputElement] => {
    const l = make('label', 'choice'), i = make('input'); i.type = type; l.append(i, text);
    i.addEventListener('change', () => { change(i.checked); });
    return [l, i];
  };
  for (const [trigger, text] of TRIGGERS) {
    const [l, i] = choice('radio', text, on => { if (on) void save({ trigger }); }); i.name = 'trigger';
    radios.set(trigger, i); keys.append(l);
  }
  const [loginLabel, login] = choice('checkbox', WORDS.tray.startAtLogin, startAtLogin => { void save({ startAtLogin }); });
  options.append(keys, loginLabel);

  /** Shows what main holds, never what was only clicked. */
  function render(): void {
    const given = consentGiven(settings), now = given ? [close, withdraw] : [agree, notNow];
    if (choices.firstChild !== now[0]) choices.replaceChildren(...now); // only when it changed: replacing drops the focus
    options.hidden = !settings; ready.hidden = !given; readyWords.textContent = W.ready(settings?.trigger ?? 'win');
    for (const [t, i] of radios) i.checked = settings?.trigger === t;
    login.checked = settings?.startAtLogin ?? false; hint.textContent = W.practiceHint(settings?.trigger ?? 'win');
  }
  let turn = 0;
  async function take(ask: Promise<Settings> | undefined): Promise<void> {
    const mine = ++turn;
    try { const s = await ask; if (s && mine === turn) settings = s; } catch { /* keep what we knew */ }
    if (!gone && mine === turn) render();
  }
  const save = (patch: Partial<Settings>): Promise<void> => take(extras?.onSettings(patch));
  const again = (): void => { void take(extras?.readSettings()); }; // the tray can change them too

  page.append(heading, consent, samples, practice, judge, options);
  render(); root.replaceChildren(page); heading.focus({ preventScroll: true });
  const stop = extras?.onPractice(fill);
  if (extras) window.addEventListener('focus', again);
  return () => { gone = true; stop?.(); window.removeEventListener('focus', again); root.replaceChildren(); };
}

import type { InsertResult, ReviewProps } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { cleanText } from '../gate/index.ts';
import { mayType, oneLine, readEdit } from './edit.ts';
import { earlyClick, route } from './keys.ts';
import { cleanMarks, pieces, type Piece } from './marks.ts';
import { once } from './once.ts';
import { captionFor, findPhrases, phraseAt, sentences, step } from './phrases.ts';
import { outcome, type Outcome } from './result.ts';
import { createStage } from './stage.ts';
import { CSS } from './styles.ts';
import { createTextPlayer, type Player } from './text-player.ts';

const W = WORDS.review;
const mounted = new WeakMap<HTMLElement, () => void>();

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className; el.textContent = text;
  return el;
}

/** Marked words in <mark>, the current phrase in one <span class="now">. */
function write(into: HTMLElement, list: readonly Piece[]): void {
  into.replaceChildren();
  let group: HTMLElement | null = null;
  for (const p of list) {
    if (!p.now) group = null;
    else if (!group) { group = make('span', 'now'); into.append(group); }
    (group ?? into).append(p.marked ? make('mark', '', p.text) : document.createTextNode(p.text));
  }
}

/** Scrolls box, and only box, until the current phrase can be seen. */
function reveal(box: HTMLElement, space: number): void {
  const now = box.querySelector('.now')?.getBoundingClientRect(), seen = box.getBoundingClientRect();
  if (now && box.scrollHeight > box.clientHeight && (now.top < seen.top || now.bottom > seen.bottom)) box.scrollTop += now.top - seen.top - space;
}

/** Fills root, which must have a set height. Returns unmount, which keeps nothing of the review once it ran. The same root can be used again. */
export function mountReview(root: HTMLElement, props: ReviewProps): () => void {
  mounted.get(root)?.();
  const unmount = once(mount(root, props)); // make no other function in here: it would keep props for as long as the host keeps unmount
  mounted.set(root, unmount);
  return unmount;
}

function mount(root: HTMLElement, props: ReviewProps): () => void {
  const { clip, translation, decision } = props, sent = props.sent === true;
  const original = cleanText(translation.text), marks = cleanMarks(decision.marks, original);
  const phrases = findPhrases(original, translation.segments, cleanText, clip?.durationSec ?? null);
  const lastEnd = phrases.length > 1 ? Math.max(...translation.segments.map(s => s.end)) : 0;

  // What the user sees and what is typed or copied is always `text`, or the editor while it is open.
  let text = original, editing = false, busy = false, copied = false, failed: Outcome | null = null;
  const partly: string[] = [], allSentences = sentences(original);
  /** The phrases, their times and the marks belong to the first text. */
  const edited = (): boolean => text !== original;
  const current = (): string => editing ? readEdit(editor.value, original, cleanText).text : text;
  let alive = true, phrase = 0;
  const stop = new AbortController(), { signal } = stop;

  const shadow = root.shadowRoot ?? root.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS); shadow.adoptedStyleSheets = [sheet];

  const button = (label: string, className: string, run: () => void): HTMLButtonElement => {
    const b = make('button', className, label);
    b.type = 'button'; b.addEventListener('click', run);
    return b;
  };

  // Words
  const heading = make('h1', '', sent ? W.sentHeading : W.heading); heading.tabIndex = -1;
  const why = make('p', 'line', sent ? W.alreadySent : decision.line); why.id = 'why'; why.hidden = !why.textContent;
  heading.setAttribute('aria-describedby', 'why');
  const recorded = make('p', 'small recorded', WORDS.labels.recordedReply); recorded.hidden = translation.recorded !== true;
  const label = make('label', 'small label'); label.id = 'english-label'; label.htmlFor = 'english-edit';
  const english = make('div', 'english'); english.setAttribute('role', 'group'); english.setAttribute('aria-labelledby', label.id);
  const editor = make('textarea', 'english'); editor.id = 'english-edit'; editor.rows = 1; editor.spellcheck = true;
  const target = make('p', 'target', W.willBeTypedIn); target.append(make('b', '', props.target.app)); target.hidden = sent || !props.target.app;
  const resultLine = make('p'); resultLine.id = 'result'; resultLine.setAttribute('role', 'status');
  const copy = button(W.copy, '', () => { copied = true; props.onCopy(current()); update(); });
  copy.setAttribute('aria-describedby', resultLine.id);
  const result = make('div', 'result'); result.append(resultLine);
  const words = make('section', 'words');
  words.append(heading, why, recorded, label, english, editor, target, result, make('p', 'small face', W.faceNote));

  // Hands, caption, player
  const stage = createStage({ clip, mirror: props.mirror, ...(props.frames && { frames: props.frames }), ...(props.read && { read: props.read, readAll: props.readAll === true }), ...(props.assets && { assets: props.assets }) });
  const caption = make('div', 'caption'), captionText = make('p'); caption.append(captionText);
  const picture = make('div', 'picture'); picture.setAttribute('role', 'group'); picture.setAttribute('aria-label', W.handsLabel);
  picture.append(stage.element, caption);
  const onTime = (t: number): void => setPhrase(phraseAt(phrases, t));
  const byText = createTextPlayer(onTime, () => update());
  byText.setLength(Math.max(clip?.durationSec || 0, lastEnd));
  /** The picture decides the time. Without one the phrases play by themselves. */
  const lead = (): Player => stage.state === 'ready' ? stage : byText;
  const play = button(W.replay, 'play', () => togglePlay());
  const previous = button(W.previous, '', () => go(-1)), next = button(W.next, '', () => go(1));
  const half = button(W.halfSpeed, '', () => {
    const on = half.getAttribute('aria-pressed') !== 'true';
    half.setAttribute('aria-pressed', String(on)); for (const p of [stage, byText]) p.setRate(on ? 0.5 : 1);
  });
  half.setAttribute('aria-pressed', 'false');
  const player = make('div', 'player'); player.append(play, previous, next, half);
  const show = make('section', 'show'); show.append(picture, player);

  // Bottom bar
  const discard = button(W.discard, '', () => { pause(); props.onDiscard(); });
  const again = button(W.again, '', () => { pause(); props.onAgain(); });
  const edit = button(W.edit, 'edge', () => openEditor());
  const cancelEdit = button(W.cancelEdit, 'edge', () => closeEditor());
  const type = button(W.type, 'wide', () => { void send(); });
  const close = button(W.close, 'wide main-action', () => { pause(); props.onDiscard(); });
  const bar = make('div', 'bar');
  if (sent) { copy.className = 'edge'; bar.append(copy, close); }
  else { result.append(copy); bar.append(discard, again, edit, cancelEdit, type); }

  const main = make('div', 'main'), page = make('div', 'page'), frameBox = make('div', 'frame');
  main.append(words, show); page.append(main, bar); frameBox.append(page);
  root.replaceChildren(); shadow.replaceChildren(frameBox);

  /** Buttons, notices and which box is open. */
  function update(): void {
    label.textContent = editing ? W.editLabel : W.fullEnglish;
    english.hidden = editing; editor.hidden = !editing; editor.readOnly = busy;
    discard.hidden = again.hidden = edit.hidden = editing; cancelEdit.hidden = !editing;
    type.hidden = !editing && failed?.typeAgain === false;
    result.hidden = !failed && !(sent && copied);
    resultLine.textContent = [failed?.line, copied ? WORDS.notice.copied : ''].filter(Boolean).join(' ');
    const copyFirst = failed !== null && !editing;
    copy.classList.toggle('main-action', copyFirst); type.classList.toggle('main-action', !copyFirst);
    for (const b of [discard, again, edit, cancelEdit, copy, close]) b.disabled = busy;
    type.disabled = busy || !mayType(current(), partly);
    const playable = stage.state === 'ready' || (phrases.length > 1 && !edited());
    play.disabled = half.disabled = busy || !playable;
    previous.disabled = next.disabled = busy || phrases.length < 2 || edited();
    play.textContent = lead().playing ? W.pause : lead().ended || lead().time === 0 ? W.replay : W.play;
  }

  function writeEnglish(): void {
    const own = !edited(), now = own && phrases.length > 1 ? phrases[phrase] ?? null : null;
    write(english, pieces(text, 0, text.length, own ? marks : [], now));
    reveal(english, 8);
  }
  /** Complete sentences only, the phrase of this moment inside them. An edited text has no phrases, so all of it shows. */
  function writeCaption(): void {
    const c = captionFor(allSentences, phrases[phrase], original.length), words = edited() ? text : original.slice(c.start, c.end);
    if (captionText.textContent !== words) caption.scrollTop = 0;
    write(captionText, edited() ? pieces(text, 0, text.length, []) : pieces(original, c.start, c.end, marks, c.now));
    fitCaption();
  }
  /** Two lines at 28, else two at 24, else 20 and scroll. */
  function fitCaption(): void {
    for (const [name, line] of [['', 34], ['s24', 30], ['s20', 26]] as const) {
      caption.className = `caption ${name}`;
      if (captionText.offsetHeight <= line * 2 + 1) break;
    }
    reveal(caption, 0);
  }
  function setPhrase(i: number): void { if (i === phrase) return; phrase = i; if (!edited()) { writeEnglish(); writeCaption(); } }

  // Playback
  function pause(): void { lead().pause(); update(); }
  function togglePlay(): void { if (play.disabled) return; if (lead().playing) pause(); else { lead().play(); update(); } }
  /** The picture follows when the clip has got there. Until then the old one stays. */
  function go(by: -1 | 1): void {
    if (next.disabled) return;
    const i = step(phrase, by, phrases.length);
    lead().pause(); lead().seek(phrases[i]?.at ?? 0); setPhrase(i); update();
  }

  // Editing and typing
  function openEditor(): void {
    pause(); editing = true; copied = false; editor.value = text; update();
    editor.focus(); editor.setSelectionRange(text.length, text.length);
  }
  function closeEditor(): void { editing = false; copied = false; editor.value = ''; update(); edit.focus(); }
  async function send(): Promise<void> {
    const value = current();
    if (busy || !mayType(value, partly)) return;
    busy = true; failed = null; copied = false; pause();
    let answer: InsertResult;
    try { answer = await props.onType(value); } catch { answer = 'error'; }
    if (!alive) return;
    failed = outcome(answer);
    if (!failed) return; // typed: stay still, the host closes the window
    if (!failed.typeAgain) partly.push(value);
    busy = false; editing = false; text = value; editor.value = '';
    update(); writeEnglish(); writeCaption(); copy.focus();
  }
  editor.addEventListener('input', e => {
    const value = editor.value, flat = oneLine(value);
    if (flat !== value && !(e as InputEvent).isComposing) { const { selectionStart, selectionEnd } = editor; editor.value = flat; editor.setSelectionRange(selectionStart, selectionEnd); }
    copied = false; update();
  });

  // Keys and clicks. The clock for the first 600 ms starts when the page is on the screen, for keys also not before this window
  // has the keyboard. Until then all are blocked. An event counts from when it was made: a busy page gets it late.
  let seen = Infinity, focused = 0;
  requestAnimationFrame(() => requestAnimationFrame(() => { seen = performance.now(); })); // the second one: the first picture is out
  if (!document.hasFocus()) window.addEventListener('focus', () => { focused = performance.now(); }, { once: true, signal });
  let down: HTMLButtonElement | null = null; // the button that Enter is held on
  document.addEventListener('keydown', e => {
    const outside = document.activeElement;
    if (outside && outside !== document.body && outside !== root) return;
    const at = shadow.activeElement;
    const action = route({
      key: e.key, repeat: e.repeat, composing: e.isComposing || e.keyCode === 229, modified: e.ctrlKey || e.altKey || e.metaKey || e.shiftKey,
      age: e.timeStamp - Math.max(seen, focused), focus: at === editor ? 'editor' : at instanceof HTMLButtonElement ? 'button' : 'other', editing, busy,
    });
    // Enter presses when it comes up, as Space does. Every button here can bring another app forward, and the repeats of a held Enter would send his chat.
    if (action === 'none' && e.key === 'Enter' && at instanceof HTMLButtonElement) { e.preventDefault(); down = at; return; }
    if (action === 'none') return;
    e.preventDefault(); e.stopPropagation();
    if (action === 'discard') { pause(); props.onDiscard(); }
    else if (action === 'leaveEdit') closeEditor();
    else if (action === 'playPause') togglePlay();
    else if (action === 'previous') go(-1);
    else if (action === 'next') go(1);
  }, { capture: true, signal });
  document.addEventListener('keyup', e => {
    if (e.key !== 'Enter') return;
    const b = down; down = null; if (b && b === shadow.activeElement) b.click();
  }, { capture: true, signal });
  window.addEventListener('blur', () => { down = null; }, { signal });
  shadow.addEventListener('click', e => {
    if (earlyClick(e.timeStamp - seen, e.timeStamp - focused)) { e.preventDefault(); e.stopPropagation(); }
  }, { capture: true, signal });

  const sizes = new ResizeObserver(() => fitCaption());
  sizes.observe(picture);
  writeEnglish(); writeCaption(); update();
  let before = stage.state;
  stage.start({
    onTime, onStop: update,
    onState(state) {
      const from: Player = before === 'ready' ? stage : byText, to = lead(), { playing, time } = from;
      before = state;
      if (from !== to) {
        from.pause();
        if (playing || time > 0) { to.seek(time); if (playing) to.play(); }
        else if (to === stage) { if (busy || editing || matchMedia('(prefers-reduced-motion: reduce)').matches) stage.still(); else stage.play(); }
      }
      update();
    },
  });
  heading.focus({ preventScroll: true });

  return () => {
    alive = false; stop.abort(); sizes.disconnect(); byText.pause(); stage.destroy();
    text = ''; editor.value = '';
    shadow.replaceChildren(); shadow.adoptedStyleSheets = []; root.replaceChildren();
    mounted.delete(root);
  };
}

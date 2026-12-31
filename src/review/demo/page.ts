// Demo only, not in the app. /?case=<name>&w=760&h=492. answer=<InsertResult or reject> sets what "Type it" gets back.
// mirror=0 shows the hands as the camera saw them.
// With serve.mjs --clip=<file> every case shows the hands of that clip. Without it there is no picture, only the text.
import { BufferSource, Input, MP4 } from 'mediabunny';
import cutOff from '../../../contracts/fixtures/cut_off.json';
import normal from '../../../contracts/fixtures/normal.json';
import { fromIris } from '../../../contracts/iris.ts';
import type { CaptureFacts, Clip, InsertResult, Mark, ReviewProps, Segment, Translation } from '../../../contracts/types.ts';
import { decide } from '../../gate/index.ts';
import { mountReview } from '../index.ts';

declare const DEMO_CLIP: boolean; // set by serve.mjs

interface Case { t: Translation; facts?: Partial<CaptureFacts>; app?: string; props?: Partial<ReviewProps>; answer?: InsertResult; marks?: Mark[] }

const makeClip = (bytes: Uint8Array<ArrayBuffer>, durationSec: number, width: number, height: number): Clip => ({ bytes, mime: 'video/mp4', durationSec, width, height, cutAtEnd: false, source: { kind: 'camera' } });
async function loadClip(): Promise<Clip> {
  const bytes = new Uint8Array(await (await fetch('/clip.mp4')).arrayBuffer());
  using input = new Input({ source: new BufferSource(bytes), formats: [MP4] });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('the clip has no video');
  return makeClip(bytes, await track.computeDuration(), await track.getDisplayWidth(), await track.getDisplayHeight());
}
const clip = DEMO_CLIP ? await loadClip() : null, LENGTH = clip?.durationSec ?? 8;

/** Phrases of equal length, so the caption changes while the clip plays. They do not match its signs. */
const spread = (t: Translation, length = LENGTH): Translation => {
  const each = (length - 0.2) / t.segments.length;
  return { ...t, segments: t.segments.map((s, i) => ({ ...s, start: 0.2 + i * each, end: (i + 1) * each })) };
};
const say = (...parts: string[]): Translation => spread({ text: parts.join(' '), confidence: 0.9, model: 'demo', segments: parts.map((text): Segment => ({ start: 0, end: 0, text })) });
const iris = (raw: unknown): Translation => { const r = fromIris(raw); if (r.status !== 'done') throw new Error('fixture has no text'); return spread(r.translation); };
const serious = say('I am allergic to penicillin.', 'Please tell the doctor before Friday.');
const long = say(
  'Thank you for meeting with me about the lease last week.', 'I read every page of the contract again and I do not agree with the new rent.',
  'My lawyer says the old agreement is still good until the end of March.', 'Please send me a written answer with the exact amount, the date it starts, and the name of the person who approved it.',
  'I also need to know whether the deposit will be returned, because nobody has told me anything about it.', 'If we cannot agree by Friday, I would like to move out and end the contract early without a fee.',
  'I am sorry this message is so long, but every part of it matters to me.',
);

const CASES: Record<string, Case> = {
  'important-confidential': { t: say('This is important and confidential.', 'The company is closing the Ohio office in May.', 'Do not tell the team yet.'), app: 'Slack' },
  'urgent': { t: say('This is urgent.', 'I need the final report before noon today.'), app: 'Outlook' },
  'medical': { t: serious },
  'emergency': { t: say('The kitchen is on fire.', 'Please come back home, everyone is outside.') },
  'cut-off': { t: iris(cutOff), facts: { cutAtEnd: true } },
  'no-segments': { t: { ...serious, segments: [] } },
  'no-hands': { t: serious, facts: { tracked: false, handsSeen: 0, signingSec: 0 }, props: { clip: makeClip(new Uint8Array([0, 0, 0, 8, 102, 116, 121, 112]), LENGTH, 640, 480) } }, // not a real video, so extraction fails
  'sent': { t: iris(normal), props: { sent: true } },
  'not-typed': { t: serious, answer: 'moved' },
  'long-text': { t: long, app: 'Outlook' },
  'recorded': { t: { ...serious, recorded: true } },
  // Extra: two phrases in one sentence, and marks the gate would never make.
  'two-phrases': { t: say('My chest hurts', 'and I need my medicine.', 'Please call my sister.') },
  'bad-marks': { t: serious, marks: [{ start: 5, end: 13 }, { start: 8, end: 16 }, { start: 17, end: 27 }, { start: 60, end: 999 }, { start: NaN, end: 4 }, { start: 9, end: 2 }] },
};

const query = new URLSearchParams(location.search), root = document.getElementById('root') as HTMLElement, html = document.documentElement;
const name = query.get('case') ?? '', chosen = CASES[name];
if (chosen) {
  const { facts, app = 'Notepad', answer = 'ok', marks } = chosen;
  const { t, props } = chosen;
  const durationSec = props?.clip?.durationSec ?? LENGTH;
  const target = { id: 1, hwnd: '1', app, elevated: false };
  const decision = decide(t, { durationSec, signingSec: durationSec - 0.8, handsSeen: 0.95, cutAtEnd: false, tracked: true, ...facts }, target);
  const did = (what: string, text = ''): void => { html.dataset.last = what; html.dataset.count = String(Number(html.dataset.count ?? 0) + 1); html.dataset.length = String(text.length); html.dataset.breaks = String(/[\r\n]/.test(text)); };
  root.style.width = `${Number(query.get('w')) || 760}px`; root.style.height = `${Number(query.get('h')) || 492}px`;
  const open = (): (() => void) => mountReview(root, {
    clip, translation: t, decision: marks ? { ...decision, marks } : decision, target, mirror: query.get('mirror') !== '0', ...props,
    onType: async text => {
      did('type', text); await new Promise(r => setTimeout(r, 150));
      const reply = query.get('answer') ?? answer;
      if (reply === 'reject') throw new Error('demo');
      return reply as InsertResult;
    },
    onCopy: text => did('copy', text), onAgain: () => did('again'), onDiscard: () => did('discard'),
  });
  let unmount = open();
  html.dataset.action = decision.action;
  // For tests: window.dispatchEvent(new Event('demo:unmount')) and 'demo:remount'.
  addEventListener('demo:unmount', () => unmount());
  addEventListener('demo:remount', () => { unmount(); unmount = open(); });
} else {
  const list = document.createElement('ul');
  for (const key of Object.keys(CASES)) {
    const item = document.createElement('li'), link = document.createElement('a');
    link.href = `?case=${key}`; link.textContent = key; item.append(link); list.append(item);
  }
  root.append(list);
}
html.dataset.ready = 'yes';

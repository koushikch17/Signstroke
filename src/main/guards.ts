// Checks on everything that comes from a window or the command line. Pure: no Electron. A bad value gives null, never an error with content.
import type { Calls, NoticeAction } from '../../contracts/ipc.ts';
import { LIMITS } from '../../contracts/limits.ts';
import type { CaptureError, CaptureFacts, Clip, Hand, HandFrame, Point, SampleId, Settings, SkinMask, Source, StopReason } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';

export type Page = 'pill' | 'review' | 'welcome';
type Obj = Record<string, unknown>;

const TEXT_MAX = 10_000, CODE_MAX = 200, FRAMES_MAX = 1_000, HANDS_MAX = 4, SECONDS_MAX = 600, SIDE_MAX = 8_192, MASK_SIDE = 256;
const REASONS = { key: 1, hands_low: 1, time: 1, size: 1 } satisfies Record<StopReason, 1>;

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max; // NaN and Infinity fail
const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
/** A key of one of our own tables. Object.hasOwn: "__proto__" and "toString" are not keys. */
const oneOf = <K extends string>(table: Record<K, unknown>, v: unknown): v is K => typeof v === 'string' && Object.hasOwn(table, v);
export const isSample = (v: unknown): v is SampleId => oneOf<SampleId>(WORDS.welcome.samples, v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= TEXT_MAX;

function readSource(v: unknown): Source | null {
  if (!isObj(v)) return null;
  if (v.kind === 'camera') return { kind: 'camera' };
  return v.kind === 'sample' && isSample(v.sample) ? { kind: 'sample', sample: v.sample } : null;
}
function readClip(v: unknown): Clip | null {
  if (!isObj(v) || !(v.bytes instanceof Uint8Array)) return null;
  const { bytes, durationSec, width, height, cutAtEnd } = v, source = readSource(v.source);
  if (bytes.byteLength === 0 || bytes.byteLength > LIMITS.maxUploadBytes || v.mime !== 'video/mp4' || !source || typeof cutAtEnd !== 'boolean') return null;
  if (!num(durationSec, 0, SECONDS_MAX) || !num(width, 0, SIDE_MAX) || !num(height, 0, SIDE_MAX) || !Number.isInteger(width) || !Number.isInteger(height)) return null;
  return { bytes: new Uint8Array(bytes), mime: 'video/mp4', durationSec, width, height, cutAtEnd, source }; // a copy with its own buffer
}
function readFacts(v: unknown): CaptureFacts | null {
  if (!isObj(v)) return null;
  const { durationSec, signingSec, handsSeen, cutAtEnd, tracked } = v;
  return num(durationSec, 0, SECONDS_MAX) && num(signingSec, 0, SECONDS_MAX) && num(handsSeen, 0, 1e6) && typeof cutAtEnd === 'boolean' && typeof tracked === 'boolean'
    ? { durationSec, signingSec, handsSeen, cutAtEnd, tracked } : null;
}
function readHand(v: unknown): Hand | null {
  if (!isObj(v) || (v.side !== 'L' && v.side !== 'R') || !num(v.score, -1e3, 1e3) || !Array.isArray(v.points) || v.points.length !== 21) return null;
  const points: Point[] = [];
  for (const p of v.points as unknown[]) {
    if (!Array.isArray(p) || p.length !== 3) return null;
    const [x, y, z] = p as unknown[];
    if (!num(x, -1e3, 1e3) || !num(y, -1e3, 1e3) || !num(z, -1e3, 1e3)) return null;
    points.push([x, y, z]);
  }
  return { side: v.side, score: v.score, points };
}
function readSkin(v: unknown): SkinMask | null {
  if (!isObj(v) || v.width !== MASK_SIDE || v.height !== MASK_SIDE) return null;
  const whole = (b: unknown): b is Uint8Array<ArrayBuffer> => b instanceof Uint8Array && b.byteLength === MASK_SIDE * MASK_SIDE;
  return whole(v.data) && whole(v.face) ? { width: MASK_SIDE, height: MASK_SIDE, data: new Uint8Array(v.data), face: new Uint8Array(v.face) } : null; // copies with their own buffer
}
/** masks: how many of the frames may have one. */
function readFrames(v: unknown, masks = 0): HandFrame[] | null {
  if (!Array.isArray(v) || v.length > FRAMES_MAX) return null;
  const frames: HandFrame[] = [];
  for (const f of v as unknown[]) {
    if (!isObj(f) || !num(f.t, -SECONDS_MAX, SECONDS_MAX) || !Array.isArray(f.hands) || f.hands.length > HANDS_MAX) return null;
    const hands = (f.hands as unknown[]).map(readHand);
    if (!hands.every(h => h !== null)) return null;
    const skin = f.skin === undefined ? null : readSkin(f.skin);
    if (f.skin !== undefined && (!skin || --masks < 0)) return null;
    frames.push({ t: f.t, hands, ...(skin && { skin }) });
  }
  return frames;
}
/** Main sets the consent time itself. Only the welcome window, which shows the words, can give consent. Any window can take it back. */
function readPatch(v: unknown, from: Page, now: number): Partial<Settings> | null {
  if (!isObj(v)) return null;
  const patch: Partial<Settings> = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'trigger' && (x === 'win' || x === 'space')) patch.trigger = x;
    else if (k === 'startAtLogin' && typeof x === 'boolean') patch.startAtLogin = x;
    else if (k === 'consentAt' && x === null) patch.consentAt = null;
    else if (k === 'consentAt' && typeof x === 'string' && from === 'welcome') patch.consentAt = new Date(now).toISOString();
    else return null;
  }
  return patch;
}

/** What each channel accepts, after the check. A call with no data gives {}. */
export type Read = { [K in keyof Calls]: Calls[K]['in'] extends void ? Record<never, never> : Calls[K]['in'] };
type Rule<K extends keyof Calls> = { from: readonly Page[]; read(v: Obj, from: Page, now: number): Read[K] | null };
const PILL = ['pill'] as const, REVIEW = ['review'] as const, WELCOME = ['welcome'] as const, ANY = ['pill', 'review', 'welcome'] as const;
const withId = (v: Obj): { id: number } | null => (isId(v.id) ? { id: v.id } : null);
const withText = (v: Obj): { id: number; text: string } | null => (isId(v.id) && isText(v.text) ? { id: v.id, text: v.text } : null);
const RULES: { [K in keyof Calls]: Rule<K> } = {
  'capture:live': { from: PILL, read: withId },
  'capture:autostop': { from: PILL, read: v => (isId(v.id) && oneOf<StopReason>(REASONS, v.reason) ? { id: v.id, reason: v.reason } : null) },
  'capture:done': { from: PILL, read: v => {
    const clip = readClip(v.clip), facts = readFacts(v.facts), frames = readFrames(v.frames);
    return isId(v.id) && clip && facts && frames ? { id: v.id, clip, facts, frames } : null;
  } },
  'capture:hands': { from: PILL, read: v => { const frames = readFrames(v.frames, LIMITS.readAheadFrames); return isId(v.id) && frames && typeof v.last === 'boolean' ? { id: v.id, frames, last: v.last } : null; } },
  'capture:failed': { from: PILL, read: v => (isId(v.id) && oneOf<CaptureError>(WORDS.captureErrors, v.code) ? { id: v.id, code: v.code } : null) },
  'notice:action': { from: PILL, read: v => (oneOf<NoticeAction>(WORDS.actions, v.action) ? { action: v.action } : null) },
  'review:type': { from: REVIEW, read: withText },
  'review:copy': { from: REVIEW, read: withText },
  'review:again': { from: REVIEW, read: withId },
  'review:discard': { from: REVIEW, read: withId },
  'sample:start': { from: WELCOME, read: v => (isSample(v.sample) ? { sample: v.sample } : null) },
  'judge:code': { from: WELCOME, read: v => {
    const code = typeof v.code === 'string' && v.code.length <= CODE_MAX ? v.code.trim() : '';
    return code ? { code } : null;
  } },
  'welcome:close': { from: WELCOME, read: () => ({}) },
  'settings:get': { from: ANY, read: () => ({}) },
  'settings:set': { from: ANY, read: readPatch },
};
export const CHANNELS = Object.keys(RULES) as (keyof Calls)[];

/** The checked data of a call, or null when it must be refused. from: the window that called, already proved. */
export function readCall<K extends keyof Calls>(name: K, data: unknown, from: Page, now: number): Read[K] | null {
  const rule: Rule<K> = RULES[name];
  if (!rule.from.includes(from) || (name === 'settings:set' && !isObj(data))) return null;
  return rule.read(isObj(data) ? data : {}, from, now) as Read[K] | null;
}
/** The id of a call whose other data was refused, so the run does not wait for a clip that never comes. */
export const callId = (data: unknown): number | null => (isObj(data) && isId(data.id) ? data.id : null);

/** getNativeWindowHandle() as the decimal text the helper reads. */
export function handleText(b: Buffer): string | null {
  const n = b.length >= 8 ? b.readBigUInt64LE(0) : b.length >= 4 ? BigInt(b.readUInt32LE(0)) : 0n;
  return n > 0n ? n.toString() : null;
}

interface Box { x: number; y: number; width: number; height: number }
export const topCentre = (work: Box, size: { width: number; height: number }): Box => ({ x: Math.round(work.x + (work.width - size.width) / 2), y: work.y, ...size });

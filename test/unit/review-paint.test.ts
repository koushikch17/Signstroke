import assert from 'node:assert/strict';
import test from 'node:test';
import type { Point } from '../../contracts/types.ts';
import type { SkinMask } from '../../src/hands/messages.ts';
import { raised } from '../../src/review/cutout.ts';
import { cutHands, type MaskCanvas, type Pen, type Pens, type Scene } from '../../src/review/paint.ts';
import type { ShownHand } from '../../src/review/player.ts';

/** One call on one of the fake canvases, with the settings that count at that moment. from: what a drawImage draws. */
interface Call { on: string; name: string; op: string; alpha: number; line: number; from: unknown }
const PICTURE = { name: 'the picture of the clip' }, W = 640, H = 480;
/** Canvases that draw nothing and write down everything. failAt: the number of the call that throws, once. */
function studio(failAt = -1): { pens: Pens; calls: Call[]; maskCanvas: MaskCanvas } {
  const calls: Call[] = [];
  const pen = (on: string): Pen => new Proxy<Record<string, unknown>>({ canvas: { name: on, width: W, height: H }, globalCompositeOperation: 'source-over', globalAlpha: 1, lineWidth: 1 }, {
    get: (own, key: string) => key in own ? own[key] : (...args: unknown[]) => {
      if (calls.push({ on, name: key, op: String(own.globalCompositeOperation), alpha: Number(own.globalAlpha), line: Number(own.lineWidth), from: args[0] }) - 1 === failAt) throw new Error('a canvas call failed');
      return key === 'createRadialGradient' ? { addColorStop() {} } : undefined;
    },
    set: (own, key: string, value) => { own[key] = value; return true; },
  }) as unknown as Pen;
  return { calls, pens: { cut: pen('cut'), one: pen('one'), part: pen('part'), skin: pen('skin') }, maskCanvas: (_, which) => ({ name: which }) as unknown as HTMLCanvasElement };
}
const drawn = (calls: readonly Call[], on: string): Call[] => calls.filter(c => c.on === on && c.name === 'drawImage'), what = (c: Call | undefined): string => (c?.from as { name?: string } | undefined)?.name ?? '';

const spots = (x: number, y: number): Point[] => Array.from({ length: 21 }, (_, i): Point => [x + (i ? (Math.floor((i - 1) / 4) - 2) * .03 : 0), y - (i ? .06 + (i - 1) % 4 * .03 : 0), 0]);
const hand = (o: Partial<ShownHand> = {}, x = .3, y = .8): ShownHand => { const points = spots(x, y); return { side: 'R', opacity: 1, masked: 1, core: 0, lost: [0, 0, 0, 0, 0], onFace: [0, 0, 0, 0, 0, 0, 0], points, held: 0, at: () => points, ...o }; };
const skin: SkinMask = { width: 4, height: 4, data: new Uint8Array(16).fill(255), face: new Uint8Array(16) }, base = { t: 1, step: 1 / 15, aspect: 4 / 3 };
const own: Scene = { ...base, hands: [hand()], masks: [{ t: 1, skin }], borrowed: [] };
const SCENES: Record<string, Scene> = {
  'a mask of its own': own,
  'two hands, masks on both sides, all the help there is': { ...own, hands: [hand({ masked: .5, core: 1, lost: [1, 0, 1, 0, 0], opacity: .5 }), hand({ core: .5 }, .7)], masks: [{ t: .95, skin }, { t: 1.05, skin }] },
  'a mask that does not fit': { ...own, hands: [hand({ masked: 0 })] },
  'the face of another moment': { ...own, masks: [], borrowed: [skin, skin] },
  'no mask at all': { ...own, masks: [] },
};

for (const [name, scene] of Object.entries(SCENES)) {
  test(`${name}: the picture comes once, last, and only where hands are`, () => {
    const { pens, calls, maskCanvas } = studio(); assert.equal(cutHands(pens, maskCanvas, PICTURE as unknown as CanvasImageSource, scene), true);
    const uses = calls.filter(c => c.from === PICTURE); assert.equal(uses.length, 1); assert.equal(calls.at(-1), uses[0], 'the last step of all');
    assert.deepEqual([uses[0]!.on, uses[0]!.name, uses[0]!.op, uses[0]!.alpha], ['cut', 'drawImage', 'source-in', 1]);
    assert.ok(drawn(calls, 'cut').slice(0, -1).every(c => what(c) === 'one'), 'only finished hands go on `cut`');
  });
  test(`${name}: the face goes away after all of the hand is there`, () => {
    const { pens, calls, maskCanvas } = studio(); cutHands(pens, maskCanvas, PICTURE as unknown as CanvasImageSource, scene);
    let since: Call[] = [], hands = 0;
    for (const c of calls) {
      if (c.on === 'one' && c.name === 'clearRect') since = [];
      if (c.on === 'one' && ['drawImage', 'fillRect'].includes(c.name)) since.push(c);
      if (c.on !== 'cut' || what(c) !== 'one') continue;
      hands++;
      const removed = since.findLastIndex(d => d.op === 'destination-out'), after = since.slice(removed + 1); assert.ok(removed > 0, 'the face was taken away, and not before the hand was drawn');
      if (scene.masks.length || scene.borrowed.length) { assert.equal(what(since[removed]), 'face'); assert.equal(after.length, 0, 'no part of this hand lies on a face'); } else assert.equal(after.length, 1, 'only the narrow fingers');
    }
    assert.ok(hands >= scene.hands.length);
  });
  test(`${name}: any canvas call that fails leaves nothing to show`, () => {
    const { pens, calls, maskCanvas } = studio(); cutHands(pens, maskCanvas, PICTURE as unknown as CanvasImageSource, scene);
    for (let n = 0; n < calls.length; n++) {
      const broken = studio(n); assert.equal(cutHands(broken.pens, broken.maskCanvas, PICTURE as unknown as CanvasImageSource, scene), false, `call ${n}, ${calls[n]!.on}.${calls[n]!.name}`);
      assert.ok(broken.calls.slice(0, n).every(c => c.from !== PICTURE)); assert.equal(broken.calls.at(-1)!.name, 'clearRect', 'what was there is wiped'); assert.equal(broken.calls.at(-1)!.on, 'cut');
    }
    const none = studio(); assert.equal(cutHands(none.pens, () => { throw new Error('no canvas'); }, PICTURE as unknown as CanvasImageSource, own), false);
  });
}
test('no hands: the picture is not used at all', () => {
  for (const hands of [[], [hand({ opacity: 0 })]]) { const { pens, calls, maskCanvas } = studio(); assert.equal(cutHands(pens, maskCanvas, PICTURE as unknown as CanvasImageSource, { ...own, hands }), false); assert.ok(calls.every(c => c.from !== PICTURE)); }
});
test('fingers on the face come back narrow, after the face is gone', () => {
  const widest = (scene: Scene): [number, number] => {
    const { pens, calls, maskCanvas } = studio(); cutHands(pens, maskCanvas, PICTURE as unknown as CanvasImageSource, scene);
    const gone = calls.findLastIndex(c => c.on === 'one' && c.op === 'destination-out'), lines = (list: Call[]): number => Math.max(0, ...list.filter(c => c.on === 'part' && c.name === 'stroke').map(c => c.line));
    return [lines(calls.slice(0, gone)), lines(calls.slice(gone))];
  };
  const [before, after] = widest({ ...own, hands: [hand({ onFace: [0, 1, 1, 0, 0, 0, 0] })] }); assert.ok(after > 0 && after < before / 2, `${after} is not narrow next to ${before}`);
  const [wide, narrow] = widest({ ...own, masks: [] }); assert.ok(narrow > 0 && narrow < wide);
});
test('without any mask a raised hand is fingers only, also beside the middle', () => {
  assert.deepEqual([[.1, .3], [.9, .6], [.1, .95]].map(([x, y]) => raised(spots(x!, y!))), [1, 1, 0]);
  const wiped = (y: number): number => { const { pens, calls, maskCanvas } = studio(); cutHands(pens, maskCanvas, PICTURE as unknown as CanvasImageSource, { ...own, masks: [], hands: [hand({}, .1, y)] }); return calls.filter(c => c.on === 'one' && c.name === 'fillRect').length; };
  assert.deepEqual([wiped(.4), wiped(.95)], [2, 1]);
});

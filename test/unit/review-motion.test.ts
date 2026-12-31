import assert from 'node:assert/strict';
import test from 'node:test';
import type { Hand, HandFrame, Point } from '../../contracts/types.ts';
import { handsAt, prepare, type Prepared } from '../../src/review/player.ts';

// ---- computed motion: the true place of every point is known at every moment
type Vec = [number, number, number];
/** A right hand seen from the back, found by MediaPipe in one of its own sample photos. Wrist at 0, middle knuckle 1 above it. */
const OPEN: readonly Vec[] = [[0, 0, 0], [-.42, -.23, -.14], [-.67, -.62, -.23], [-.8, -1.01, -.3], [-.96, -1.29, -.37], [-.3, -1.01, -.31], [-.33, -1.57, -.45], [-.32, -1.9, -.52], [-.3, -2.15, -.56], [0, -1, -.32], [.09, -1.6, -.44], [.14, -1.96, -.5], [.2, -2.23, -.54], [.25, -.92, -.33], [.4, -1.44, -.46], [.5, -1.77, -.53], [.58, -2.02, -.57], [.45, -.81, -.35], [.63, -1.19, -.47], [.75, -1.41, -.52], [.84, -1.61, -.54]];
const BONES: readonly (readonly [number, number])[] = [0, 1, 2, 3, 4].flatMap(f => [0, 1, 2, 3].map(i => [i ? f * 4 + i : 0, f * 4 + i + 1] as const));
const ASPECT = 4 / 3, SIZE = 0.16, WIDE = 352, HIGH = 264;
/** x and y of the wrist in 0..1 of the picture, turns in radians, close per finger 0..1. */
interface Pose { x: number; y: number; roll?: number; yaw?: number; pitch?: number; close?: number | number[] }
type Scene = (t: number) => { side: 'L' | 'R'; pose: Pose }[];

const turn = (a: number, b: number, by: number): [number, number] => [a * Math.cos(by) - b * Math.sin(by), a * Math.sin(by) + b * Math.cos(by)];
function shape(side: 'L' | 'R', { x, y, roll = 0, yaw = 0, pitch = 0, close = 0 }: Pose): Point[] {
  const hand = OPEN.map((p): Vec => [...p]);
  for (let f = 0; f < 5; f++) {
    const c = typeof close === 'number' ? close : close[f] ?? 0;
    let bent = 0;
    for (let i = 1; i <= 3; i++) {
      const a = OPEN[f * 4 + i]!, b = OPEN[f * 4 + i + 1]!, from = hand[f * 4 + i]!;
      let [bx, by, bz]: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      bent += c * (f ? [1.3, 1.6, 1][i - 1]! : 0.35);
      if (f) [by, bz] = turn(by, bz, -bent); else [bx, by] = turn(bx, by, bent);
      hand[f * 4 + i + 1] = [from[0] + bx, from[1] + by, from[2] + bz];
    }
  }
  return hand.map(([a, b, c]): Point => {
    if (side === 'L') a = -a;
    [a, c] = turn(a, c, yaw); [b, c] = turn(b, c, pitch); [a, b] = turn(a, b, roll);
    return [x + a * SIZE / ASPECT, y + b * SIZE, c * SIZE / ASPECT];
  });
}
const { sin, PI } = Math;
/** 0 before a, 1 after b, smooth between. */
const ease = (t: number, a: number, b: number): number => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * k * (10 - 15 * k + 6 * k * k); };
const SCENES = {
  hold: t => [{ side: 'R', pose: { x: .6 + .01 * sin(t), y: .7 + .01 * sin(t * .8), roll: .05 * sin(t * .9), close: .15 } }],
  shape: t => [{ side: 'R', pose: { x: .5 + .08 * sin(t * 2.1), y: .7 + .05 * sin(t * 1.7), roll: .9 * sin(t * 5), yaw: .6 * sin(t * 3.1), close: [0, 1, 2, 3, 4].map(f => .5 - .5 * Math.cos(t * 6 - f * .3)) } }],
  fast: t => [{ side: 'R', pose: { x: .5 + .2 * sin(t * 7.5), y: .7, close: .1 } }], // 1.5 picture widths a second at most
  stops: t => [{ side: 'R', pose: { x: .25 + .5 * (ease(t % 4, .8, 1.4) - ease(t % 4, 2.8, 3.4)), y: .7 - .1 * (ease(t % 4, 1.8, 2.1) - ease(t % 4, 2.9, 3.4)), roll: .8 * ease(t % 4, .8, 1.3) - .8 * ease(t % 4, 2.9, 3.3) } }], // 1.6 at most, with rests
  cross: t => [{ side: 'R', pose: { x: .5 + .3 * sin(t * 2.4), y: .72 } }, { side: 'L', pose: { x: .5 - .3 * sin(t * 2.4), y: .72 } }],
  meet: t => [{ side: 'R', pose: { x: .68 + .13 * sin(t * 4), y: .72, roll: -.4 } }, { side: 'L', pose: { x: .32 - .13 * sin(t * 4), y: .72, roll: .4 } }], // they come close and go back
} satisfies Record<string, Scene>;
/** Same numbers every run. */
function random(seed: number): () => number {
  let s = seed;
  return () => { s = s + 0x6D2B79F5 | 0; let r = Math.imul(s ^ s >>> 15, 1 | s); r = r + Math.imul(r ^ r >>> 7, 61 | r) ^ r; return ((r ^ r >>> 14) >>> 0) / 4294967296; };
}
interface Film { fps: number; seconds?: number; noise?: number; drop?: number; uneven?: number; sameLabel?: boolean; seed?: number; alone?: boolean }
/** What a tracker would hand over: uneven times, small errors, missed frames. */
function film(scene: Scene, { fps, seconds = 8, noise = .003, drop = .05, uneven = .12, sameLabel = false, seed = 1, alone = false }: Film): HandFrame[] {
  const next = random(seed), wild = (): number => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * PI * next()) * noise, out: HandFrame[] = [];
  let before = false;
  for (let i = 0; i <= seconds * fps; i++) {
    const t = Math.max(0, (i + (i ? (next() * 2 - 1) * uneven : 0)) / fps), missed: boolean = i > 1 && next() < drop && !(alone && before), kind = next();
    before = missed;
    if (missed && kind < .5) continue; // no picture at all, or a picture without hands
    out.push({ t, hands: missed ? [] : scene(t).map(({ side, pose }): Hand => ({ side: sameLabel ? 'L' : side, score: .9, points: shape(side, pose).map(([x, y, z]): Point => [x + wild(), y + wild(), z + 2 * wild()]) })) });
  }
  return out;
}

// ---- measuring, in pixels of the 352 x 264 stage
interface Marks { mean: number; p95: number; shake: number; delayMs: number; peak: number; bone: number; swaps: number; empty: number }
const rms = (all: readonly number[]): number => Math.hypot(...all) / Math.sqrt(all.length || 1);
const at = (all: readonly number[], k: number): number => [...all].sort((a, b) => a - b)[Math.floor(k * (all.length - 1))] ?? 0;
const px = (a: Point, b: Point): number => Math.hypot((a[0] - b[0]) * WIDE, (a[1] - b[1]) * HIGH);
const long = (p: readonly Point[], [a, b]: readonly [number, number]): number => Math.hypot((p[a]![0] - p[b]![0]) * ASPECT, p[a]![1] - p[b]![1], (p[a]![2] - p[b]![2]) * ASPECT);
function measure(frames: HandFrame[], scene: Scene, look: (p: Prepared, t: number) => { hands: { points: readonly Point[] }[] } = handsAt): Marks {
  const p = prepare(frames), from = frames[0]!.t, to = frames.at(-1)!.t, STEP = 1 / 60, errors: number[] = [], shake: number[] = [], bones: number[] = [], peaks: number[] = [];
  let swaps = 0, empty = 0;
  /** The drawn hand next to the true one, or null. */
  const pair = (t: number, truth = t): [readonly Point[], Point[]][] => {
    const drawn = look(p, t).hands, real = scene(truth).map(h => shape(h.side, h.pose));
    return real.flatMap(r => { const near = [...drawn].sort((a, b) => px(a.points[0]!, r[0]!) + px(a.points[4]!, r[4]!) - px(b.points[0]!, r[0]!) - px(b.points[4]!, r[4]!))[0]; return near ? [[near.points, r] as [readonly Point[], Point[]]] : []; });
  };
  const off = (t: number, truth: number): number[] => pair(t, truth).flatMap(([a, b]) => a.map((q, i) => px(q, b[i]!)));
  for (let t = from; t <= to; t += STEP) {
    const now = pair(t), before = pair(t - STEP), after = pair(t + STEP);
    if (now.length < scene(t).length) empty++;
    errors.push(...off(t, t));
    for (const [a, b] of now) for (const bone of BONES) bones.push(Math.abs(long(a, bone) - long(b, bone)) * HIGH);
    if (t - STEP > from && t + STEP < to && before.length === now.length && after.length === now.length) now.forEach(([a, b], n) => a.forEach((q, i) => {
      const bend = (k: 0 | 1, all: 0 | 1): number => before[n]![all][i]![k] - 2 * (all ? b : a)[i]![k] + after[n]![all][i]![k];
      shake.push(Math.hypot((bend(0, 0) - bend(0, 1)) * WIDE, (bend(1, 0) - bend(1, 1)) * HIGH) / STEP / STEP);
    }));
  }
  let delayMs = 0, best = Infinity;
  for (let ms = -80; ms <= 80; ms += 2) { const all: number[] = []; for (let t = from + .1; t < to - .1; t += .02) all.push(...off(t, t - ms / 1000)); const e = rms(all); if (e < best) { best = e; delayMs = ms; } }
  // How much of each turning point of the wrist is lost, as a share of the way from side to side.
  const wide = (t: number): number => scene(t)[0]!.pose.x;
  for (let t = from + .1; t < to - .1; t += .005) if ((wide(t) - wide(t - .005)) * (wide(t + .005) - wide(t)) < 0) {
    const sign = Math.sign(wide(t) - .5), near: number[] = [];
    for (let d = -.1; d <= .1; d += .005) for (const [a] of pair(t + d).slice(0, 1)) near.push(sign * (a[0]![0] - .5));
    if (near.length) peaks.push(1 - Math.max(...near) / Math.abs(wide(t) - .5));
  }
  // A hand that was drawn over one true hand and is now over the other.
  const who: string[] = [];
  if (scene(0).length === 2) for (let t = from; t <= to; t += STEP) {
    const drawn = handsAt(p, t).hands, real = scene(t).map(h => shape(h.side, h.pose));
    if (drawn.length !== 2) continue;
    const way = (n: number, m: number): number => rms(drawn[n]!.points.map((q, i) => px(q, real[m]![i]!))), straight = way(0, 0) + way(1, 1), swapped = way(0, 1) + way(1, 0);
    if (Math.abs(straight - swapped) < 8) continue; // too close to call
    const now = straight < swapped ? 'straight' : 'swapped';
    if (who.at(-1) !== now) who.push(now);
  }
  swaps = Math.max(0, who.length - 1);
  return { mean: errors.reduce((a, b) => a + b, 0) / errors.length, p95: at(errors, .95), shake: rms(shake), delayMs, peak: peaks.length ? peaks.reduce((a, b) => a + b, 0) / peaks.length : 0, bone: at(bones, .95), swaps, empty };
}

// ---- tests
const clean = { noise: 0, drop: 0, uneven: .12 }, rest: Scene = () => [{ side: 'R', pose: { x: .6, y: .7 } }];
const wristX = (p: Prepared, t: number): number => handsAt(p, t).hands[0]!.points[0]![0];

test('the drawn hand is close to the real one, in pixels of the stage', () => {
  // [mean, 95 of 100, shaking in px/s2] at 8, 12 and 15 readings a second. With straight lines and no smoothing: fast at 12 was 2.45, 7.75, 4337.
  const most: [keyof typeof SCENES, [number, number, number][]][] = [
    ['hold', [[.85, 1.7, 220], [.75, 1.5, 220], [.7, 1.4, 260]]], ['shape', [[1.7, 4, 1600], [1.45, 3.1, 1600], [1.25, 2.6, 1500]]],
    ['fast', [[3.4, 14, 2900], [1.8, 4.8, 2600], [1.2, 2.5, 2100]]], ['stops', [[2, 4, 1800], [1.15, 2.8, 950], [1, 2, 800]]],
  ];
  for (const [name, limits] of most) [8, 12, 15].forEach((fps, i) => {
    const m = measure(film(SCENES[name], { fps, seconds: 6 }), SCENES[name]), [mean, p95, shake] = limits[i]!;
    assert.ok(m.mean < mean && m.p95 < p95 && m.shake < shake, `${name} at ${fps}: ${JSON.stringify(m)}`);
  });
});
test('nothing comes late, and a fast sign keeps its full width', () => {
  for (const fps of [8, 12, 15]) {
    const m = measure(film(SCENES.fast, { fps, seconds: 6 }), SCENES.fast);
    assert.ok(Math.abs(m.delayMs) <= 4, `delay ${m.delayMs} ms`); assert.ok(m.peak < (fps === 8 ? .12 : .08), `lost ${m.peak}`);
  }
});
test('a finger keeps its length while the hand turns', () => {
  const spin: Scene = t => [{ side: 'R', pose: { x: .5, y: .5, roll: 5 * sin(t * 3), yaw: .5 * sin(t * 2) } }]; // up to 15 radians a second
  const p = prepare(film(spin, { fps: 12, ...clean })), off: number[] = [];
  for (let t = .3; t < 7.7; t += 1 / 60) { const a = handsAt(p, t).hands[0]!.points, b = shape('R', spin(t)[0]!.pose); for (const bone of BONES) off.push(Math.abs(long(a, bone) / long(b, bone) - 1)); }
  assert.ok(at(off, .95) < .06, `${at(off, .95)}`); // straight lines between the points: a fifth shorter half way
});
test('left and right stay apart when hands cross, or meet and go back', () => {
  for (const scene of [SCENES.cross, SCENES.meet]) for (const fps of [8, 12, 15]) for (const sameLabel of [false, true]) for (const seed of [1, 2, 3]) {
    const frames = film(scene, { fps, sameLabel, seed, seconds: 6, alone: true, uneven: fps === 8 ? 0 : .12 }), p = prepare(frames), m = measure(frames, scene);
    assert.equal(p.tracks.length, 2, 'two hands, two tracks'); assert.equal(m.swaps, 0, `${fps} ${sameLabel} ${seed}`);
    if (!sameLabel) assert.deepEqual(p.tracks.map(k => k.side), ['R', 'L']);
  }
});
test('hands that cross are followed when one of them is not seen just then', () => {
  for (const fps of [8, 15]) {
    const frames = film(SCENES.cross, { fps, noise: .003, drop: 0, seconds: 3, uneven: fps === 8 ? 0 : .12 }), mid = PI / 2.4; // both at x .5
    const nearest = frames.reduce((a, b) => Math.abs(b.t - mid) < Math.abs(a.t - mid) ? b : a);
    nearest.hands.splice(1, 1);
    assert.equal(measure(frames, SCENES.cross).swaps, 0); assert.equal(prepare(frames).tracks.length, 2);
  }
});
test('one wild reading does not throw the hand', () => {
  for (const fps of [12, 15]) {
    const frames = film(rest, { fps, noise: .002, drop: 0 }), n = fps * 3, t = frames[n]!.t;
    frames[n]!.hands[0]!.points = frames[n]!.hands[0]!.points.map(([x, y, z], i): Point => i === 8 ? [x + .1, y + .15, z] : [x, y, z]); // one fingertip
    frames[n + 20]!.hands[0]!.points = frames[n + 20]!.hands[0]!.points.map(([x, y, z]): Point => [x + .15, y, z]); // the whole hand
    frames[n + 40]!.hands = [{ side: 'L', score: .9, points: shape('L', { x: .1, y: .3 }) }]; // somewhere else
    const p = prepare(frames), truth = shape('R', rest(0)[0]!.pose);
    assert.equal(p.tracks.length, 1, 'no second hand flashes up');
    for (const at of [t, frames[n + 20]!.t, frames[n + 40]!.t]) for (let d = -.1; d <= .1; d += .02) handsAt(p, at + d).hands[0]!.points.forEach((q, i) => assert.ok(px(q, truth[i]!) < 4, `${i} is ${px(q, truth[i]!)} px off`));
  }
});
test('the wrist never runs past its readings', () => {
  const jump: Scene = t => [{ side: 'R', pose: { x: t < 1 ? .3 : .55, y: .7 } }], p = prepare(film(jump, { fps: 12, ...clean, seconds: 2 }));
  let before = 0;
  for (let t = 0; t < 2; t += .005) { const x = wristX(p, t); assert.ok(x >= .3 - 1e-3 && x <= .55 + 1e-3, `${x} at ${t}`); assert.ok(x >= before - 1e-3, 'only forward'); before = x; }
});
test('no jump in speed at a reading', () => {
  const p = prepare(film(SCENES.fast, { fps: 12, ...clean })), D = 1e-4;
  for (const t of [...p.tracks[0]!.path.t].slice(2, -2)) assert.ok(Math.abs((wristX(p, t + D) - wristX(p, t)) - (wristX(p, t) - wristX(p, t - D))) / D < .03);
});
test('nothing is smoothed across a gap', () => {
  const two: Scene = t => t < 1.02 ? [{ side: 'R', pose: { x: .4, y: .7 } }] : t > 1.4 ? [{ side: 'R', pose: { x: .5, y: .7 } }] : [];
  const p = prepare(film(two, { fps: 12, ...clean, uneven: 0, seconds: 3 }));
  assert.equal(p.tracks.length, 2);
  for (let t = 0; t < 3; t += .01) for (const h of handsAt(p, t).hands) assert.ok(Math.min(Math.abs(h.points[0]![0] - .4), Math.abs(h.points[0]![0] - .5)) < 1e-6);
});
test('a hand fades in and out over 0.1 s, but not where the clip starts or ends', () => {
  const some: Scene = t => t > .95 && t < 2.05 ? [{ side: 'R', pose: { x: .4 + t * .05, y: .7 } }] : [];
  const p = prepare(film(some, { fps: 10, ...clean, uneven: 0, seconds: 3 })), seen = (t: number): number => Math.round((handsAt(p, t).hands[0]?.opacity ?? 0) * 100) / 100;
  assert.deepEqual([.99, 1, 1.05, 1.1, 1.5, 2].map(seen), [0, 0, .5, 1, 1, 1]);
  assert.deepEqual([2.05, 2.09, 2.1, 2.2].map(seen), [.5, .1, 0, 0]);
  const last = handsAt(p, 2.05).hands[0]!.points[0]![0]; assert.ok(Math.abs(last - .5) < 1e-6, 'it waits in its last place and is not moved on');
  const all = prepare(film(rest, { fps: 10, ...clean, seconds: 2 }), ASPECT, 2.1);
  assert.deepEqual([0, 1, 2, 2.1, 2.2].map(t => handsAt(all, t).hands.map(h => h.opacity)), [[1], [1], [1], [1], [1]], 'the last picture stays');
});
test('the first moment with a hand', () => {
  const after = (from: number): Scene => t => t > from ? rest(t) : [];
  assert.equal(prepare([]).first, 0); assert.equal(prepare(film(rest, { fps: 10, ...clean })).first, 0);
  const p = prepare(film(after(.95), { fps: 10, ...clean, uneven: 0 }));
  assert.ok(Math.abs(p.first - 1.1) < 1e-6); assert.equal(handsAt(p, p.first).hands[0]!.opacity > .99, true);
});
test('the notice stays when the hands are gone for over a second before the clip ends', () => {
  const until = (end: number): Scene => t => t < end ? rest(t) : [], says = (p: Prepared, ...at: number[]): boolean[] => at.map(t => handsAt(p, t).missing);
  const cut = film(until(1.55), { fps: 10, ...clean, uneven: 0, seconds: 1.5 });
  assert.deepEqual(says(prepare(cut, ASPECT, 4), 1, 1.5, 1.8, 3.9, 4, 4.4), [false, false, true, true, true, true]);
  assert.deepEqual(says(prepare(cut, ASPECT, 2.4), 1.8, 2.4), [false, false]); assert.deepEqual(says(prepare(cut), 1.8), [false]);
  assert.deepEqual(says(prepare(film(until(1.55), { fps: 10, ...clean, uneven: 0, seconds: 4 })), 1.5, 1.8, 4), [false, true, true], 'without a clip the last frame counts');
  const one: Scene = t => t < 1.55 ? SCENES.meet(t) : SCENES.meet(t).slice(0, 1);
  assert.deepEqual(says(prepare(film(one, { fps: 10, ...clean, seconds: 4 })), 1.5, 3, 4), [false, false, false], 'one hand is still there');
});
test('25 seconds of two hands are ready quickly', () => {
  const frames = film(SCENES.cross, { fps: 15, seconds: 25 }), times: number[] = [];
  // About 25 ms here. The bar is high because other work shares the machine: it only catches a real slip.
  for (let i = 0; i < 6; i++) { const t = performance.now(); prepare(frames); times.push(performance.now() - t); }
  assert.ok(Math.min(...times) < 100, `${times.map(Math.round)} ms`);
});

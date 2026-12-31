import type { Point } from '../../contracts/types.ts';

/** Joint n hangs on PARENT[n]. A parent always has the smaller number. 0 is the wrist. */
const PARENT = [0, 0, 1, 2, 3, 0, 5, 6, 7, 0, 9, 10, 11, 0, 13, 14, 15, 0, 17, 18, 19], JOINTS = 21, ROW = JOINTS * 3;
/** Seconds of smoothing for a hand at rest. */
const SLOW_SEC = 0.16;
/** At this speed, in picture heights a second, the smoothing is half as long. At four times this speed there is almost none. */
const HALF_SPEED = 0.35;
/** Seconds of the fit that finds the speed. */
const SPEED_SEC = 0.12;
/** A reading further off than this many usual errors is movement. The place is a mean of five readings, so its error is smaller. */
const TRUST = 1.1, PLACE_NOISE = 0.5;
/** Speed is taken as the fastest within this many seconds, so the start, the end and the turning point of a quick sign stay sharp. */
const NEAR_SEC = 0.1;

/**
 * One hand as a smooth curve. Row i holds, for every joint, x y z at time t[i]: the wrist by its place, each other joint by the
 * way from its parent. v is the speed of each number, len the length of each bone. The unit is the picture's height, on all three axes.
 */
export interface Path { aspect: number; t: Float64Array; at: Float64Array; v: Float64Array; len: Float64Array }

/** What each reading from `from` on adds to the value and to the slope at one reading. */
interface Kernel { from: number; count: number; value: Float64Array; slope: Float64Array }
/**
 * A parabola laid through the readings near i, with more weight close by. A parabola keeps the turning points that a plain average
 * would cut off. With fewer than three readings it is a line, then the reading itself. column: leave its wild readings out.
 */
function kernel(t: Float64Array, i: number, sec: number, bad: Uint8Array | null, column: number, k: Kernel): void {
  const weight = (j: number): number => { const d = (t[j]! - t[i]!) / sec; return d * d < 18 ? Math.exp(-0.5 * d * d) : 0; };
  let from = i, to = i, n = 0, s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  while (from > 0 && weight(from - 1)) from--;
  while (to + 1 < t.length && weight(to + 1)) to++;
  if (to - from >= k.value.length) { k.value = new Float64Array((to - from + 1) * 2); k.slope = new Float64Array((to - from + 1) * 2); }
  for (let j = from; j <= to; j++) {
    const d = (t[j]! - t[i]!) / sec, w = bad?.[j * WIDTH + column] ? 0 : weight(j), wd = w * d, wd2 = wd * d;
    k.value[j - from] = w;
    if (w) { n++; s0 += w; s1 += wd; s2 += wd2; s3 += wd2 * d; s4 += wd2 * d * d; }
  }
  k.from = from; k.count = to - from + 1;
  const c0 = s2 * s4 - s3 * s3, c1 = s2 * s3 - s1 * s4, c2 = s1 * s3 - s2 * s2, det = s0 * c0 + s1 * c1 + s2 * c2, flat = s0 * s2 - s1 * s1;
  let v0 = 0, v1 = 0, v2 = 0, d0 = 0, d1 = 0, d2 = 0;
  if (n > 2 && det > 1e-9) { v0 = c0 / det; v1 = c1 / det; v2 = c2 / det; d0 = v1; d1 = (s0 * s4 - s2 * s2) / det; d2 = (s1 * s2 - s0 * s3) / det; }
  else if (n > 1 && flat > 1e-9) { v0 = s2 / flat; v1 = -s1 / flat; d0 = v1; d1 = s0 / flat; }
  else if (n) v0 = 1 / s0;
  else k.value[i - from] = v0 = 1; // nothing near but wild readings
  for (let j = from; j <= to; j++) {
    const d = (t[j]! - t[i]!) / sec, w = k.value[j - from]!;
    k.value[j - from] = w * (v0 + v1 * d + v2 * d * d); k.slope[j - from] = w * (d0 + d1 * d + d2 * d * d) / sec;
  }
}
const newKernel = (): Kernel => ({ from: 0, count: 0, value: new Float64Array(64), slope: new Float64Array(64) });
function sum(by: Float64Array, { from, count }: Kernel, y: Float64Array, column: number): number {
  let all = 0;
  for (let n = 0, c = from * WIDTH + column; n < count; n++, c += WIDTH) all += by[n]! * y[c]!;
  return all;
}

/** rows: readings with a wild number. cells: which numbers. */
interface Wild { rows: Uint8Array; cells: Uint8Array }
/**
 * A single reading far off the way between its neighbours, while they themselves hardly move, is a mistake of the tracker.
 * sudden: a there-and-back that a hand could make in the time is left alone, so the bar is higher when readings are further apart.
 */
function wild(t: Float64Array, y: Float64Array, size: number): Wild {
  const n = t.length, cells = new Uint8Array(n * WIDTH), rows = new Uint8Array(n);
  const way = (i: number, j: number, c: number): number => Math.hypot(y[i * WIDTH + c]! - y[j * WIDTH + c]!, y[i * WIDTH + c + 1]! - y[j * WIDTH + c + 1]!);
  for (let i = 1; i < n - 1; i++) {
    const k = (t[i]! - t[i - 1]!) / (t[i + 1]! - t[i - 1]!), sudden = size * Math.max(0.3, 12.5 * (t[i + 1]! - t[i - 1]!) ** 2);
    for (let c = 0; c < WIDTH; c += 3) {
      const off = (e: number): number => y[i * WIDTH + c + e]! - y[(i - 1) * WIDTH + c + e]! * (1 - k) - y[(i + 1) * WIDTH + c + e]! * k;
      const around = Math.max(way(i - 1, i + 1, c), i > 1 ? way(i - 2, i - 1, c) : 0, i + 2 < n ? way(i + 1, i + 2, c) : 0);
      if (Math.hypot(off(0), off(1)) > sudden + 1.5 * around) { rows[i] = 1; cells.fill(1, i * WIDTH + c, i * WIDTH + c + 3); }
    }
  }
  return { rows, cells };
}

/** A wild reading in this column under the kernel: the kernel must be made without it. */
function wildNear({ rows, cells }: Wild, { from, count }: Kernel, column: number): boolean {
  for (let n = 0; n < count; n++) if (rows[from + n] && cells[(from + n) * WIDTH + column]) return true;
  return false;
}
/** Seconds of smoothing for every reading: much while the hand rests, next to nothing while it moves fast. */
function spans(t: Float64Array, y: Float64Array, bad: Wild, groups: readonly (readonly number[])[]): Float64Array {
  const n = t.length, speed = new Float64Array(n), out = new Float64Array(n), k = newKernel();
  const steps = n > 1 ? (t[n - 1]! - t[0]!) / (n - 1) : 0, sec = Math.max(SPEED_SEC, steps * 0.8), near = Math.max(NEAR_SEC, steps * 1.3);
  for (let i = 0; i < n; i++) {
    kernel(t, i, sec, null, 0, k);
    for (const group of groups) {
      let all = 0;
      for (const joint of group) for (let c = joint * 3; c < joint * 3 + 2; c++) {
        const own = wildNear(bad, k, c);
        if (own) kernel(t, i, sec, bad.cells, c, k);
        all += sum(k.slope, k, y, c) ** 2;
        if (own) kernel(t, i, sec, null, 0, k);
      }
      speed[i] = Math.max(speed[i]!, Math.sqrt(all / group.length));
    }
  }
  for (let i = 0; i < n; i++) {
    let most = speed[i]!;
    for (let j = i - 1; j >= 0 && t[i]! - t[j]! <= near; j--) most = Math.max(most, speed[j]!);
    for (let j = i + 1; j < n && t[j]! - t[i]! <= near; j++) most = Math.max(most, speed[j]!);
    out[i] = SLOW_SEC / (1 + (most / HALF_SPEED) ** 2);
  }
  return out;
}
/** The place of a hand is the middle of its palm: five readings together shake less than the wrist alone. Row PLACE holds it. */
const PALM = [0, 5, 9, 13, 17], PLACE = 21, WIDTH = 66, OF_PLACE = [[PLACE]], OF_SHAPE = [[0], ...[0, 1, 2, 3, 4].map(f => [1, 2, 3, 4].map(i => f * 4 + i))];
/** An error of the tracker is at most this much of the picture's height. More is taken for movement. */
const MOST_NOISE = 0.006;

/** The usual error of one number: how far readings lie off the way between their neighbours in the calmest fifth of the track. */
function noiseOf(t: Float64Array, y: Float64Array): number {
  const all: number[] = [];
  for (let i = 1; i < t.length - 1; i++) {
    const k = (t[i]! - t[i - 1]!) / (t[i + 1]! - t[i - 1]!), share = 2 * (1 + k * k + (1 - k) ** 2);
    let sum = 0;
    for (let c = 0; c < PLACE * 3; c++) if (c % 3 < 2) sum += (y[i * WIDTH + c]! - y[(i - 1) * WIDTH + c]! * (1 - k) - y[(i + 1) * WIDTH + c]! * k) ** 2 / share;
    all.push(sum / PLACE);
  }
  return Math.min(MOST_NOISE, Math.sqrt(all.sort((p, q) => p - q)[Math.floor(all.length / 5)] ?? 0));
}

/**
 * Takes the shaking out. Where the smooth value of a group of joints is further from the readings than the tracker's usual error
 * explains, the hand really moved like that, and the readings win.
 */
function calm(t: Float64Array, raw: Float64Array, bad: Wild, groups: readonly (readonly number[])[], sec: Float64Array, noise: number, out: Float64Array): void {
  const n = t.length, { cells } = bad, k = newKernel(), own = newKernel(), off = groups.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    const apart = Math.max(i ? t[i]! - t[i - 1]! : 0, i + 1 < n ? t[i + 1]! - t[i]! : 0);
    kernel(t, i, sec[i]!, null, 0, k);
    groups.forEach((group, g) => {
      let all = 0, count = 0;
      for (const joint of group) for (let e = 0; e < 3; e++) {
        const column = joint * 3 + e, c = i * WIDTH + column;
        if (wildNear(bad, k, column)) { kernel(t, i, cells[c] ? Math.max(sec[i]!, apart * 0.7) : sec[i]!, cells, column, own); out[c] = sum(own.value, own, raw, column); }
        else out[c] = sum(k.value, k, raw, column);
        if (e < 2 && !cells[c]) { all += (raw[c]! - out[c]!) ** 2; count++; }
      }
      off[g]![i] = count ? all / count : 0;
    });
  }
  groups.forEach((group, g) => {
    const far = off[g]!;
    for (let i = 0; i < n; i++) {
      const near = (far[i]! * 2 + (far[i - 1] ?? far[i]!) + (far[i + 1] ?? far[i]!)) / 4, real = near > 0 ? Math.max(0, 1 - (TRUST * noise) ** 2 / near) : 0;
      if (real) for (const joint of group) for (let e = 0; e < 3; e++) { const c = i * WIDTH + joint * 3 + e; if (!cells[c]) out[c] = out[c]! + (raw[c]! - out[c]!) * real; }
    }
  });
}

/**
 * The curve for one hand, made once. Centred: it looks as far ahead as back, so nothing comes late. By time, not by number of
 * readings. readings must be in order of time, without a long gap, in picture heights on all three axes. aspect is only for pointsAt.
 */
export function makePath(readings: readonly { t: number; points: readonly Point[] }[], aspect: number, size: number): Path {
  const n = readings.length, t = Float64Array.from(readings, r => r.t), raw = new Float64Array(n * WIDTH), soft = new Float64Array(n * WIDTH);
  readings.forEach(({ points }, i) => {
    const o = [0, 1, 2].map(e => PALM.reduce((sum, j) => sum + points[j]![e]!, 0) / PALM.length);
    for (let j = 0; j <= PLACE; j++) for (let e = 0; e < 3; e++) raw[i * WIDTH + j * 3 + e] = j === PLACE ? o[e]! : points[j]![e]! - o[e]!;
  });
  const bad = wild(t, raw, size), noise = noiseOf(t, raw);
  calm(t, raw, bad, OF_PLACE, spans(t, raw, bad, OF_PLACE), noise * PLACE_NOISE, soft);
  calm(t, raw, bad, OF_SHAPE, spans(t, raw, bad, OF_SHAPE), noise, soft);
  const at = new Float64Array(n * ROW), v = new Float64Array(n * ROW), len = new Float64Array(n * JOINTS);
  for (let i = 0; i < n; i++) for (let j = 0; j < JOINTS; j++) {
    const k = i * ROW + j * 3, from = i * WIDTH + j * 3, to = i * WIDTH + PARENT[j]! * 3;
    for (let e = 0; e < 3; e++) at[k + e] = j ? soft[from + e]! - soft[to + e]! : soft[from + e]! + soft[i * WIDTH + PLACE * 3 + e]!;
    len[i * JOINTS + j] = Math.hypot(at[k]!, at[k + 1]!, at[k + 2]!);
  }
  speeds(t, at, v);
  return { aspect, t, at, v, len };
}

/** The speed at each reading, from the parabola through it and its neighbours, held back.
 * The wrist never runs past its readings: its x, y and z each stay between the two on both sides. A bone turns, so x and y may each
 * go a little further, but it keeps its length and stops when the readings stop. */
function speeds(t: Float64Array, at: Float64Array, v: Float64Array): void {
  const n = t.length;
  if (n < 2) return;
  const s = [0, 0, 0], e = [0, 0, 0], m = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < ROW; c += 3) {
    const h0 = i ? t[i]! - t[i - 1]! : 0, h1 = i + 1 < n ? t[i + 1]! - t[i]! : 0, k = i * ROW + c;
    for (let a = 0; a < 3; a++) {
      s[a] = h0 ? (at[k + a]! - at[k + a - ROW]!) / h0 : 0; e[a] = h1 ? (at[k + a + ROW]! - at[k + a]!) / h1 : 0;
      m[a] = !h0 ? e[a]! : !h1 ? s[a]! : (s[a]! * h1 + e[a]! * h0) / (h0 + h1);
    }
    let hold = 1;
    if (h0 && h1 && c === 0) { for (let a = 0; a < 3; a++) m[a] = s[a]! * e[a]! <= 0 ? 0 : Math.sign(m[a]!) * Math.min(Math.abs(m[a]!), 3 * Math.min(Math.abs(s[a]!), Math.abs(e[a]!))); }
    else if (h0 && h1) { const most = 1.5 * Math.min(Math.hypot(s[0]!, s[1]!, s[2]!), Math.hypot(e[0]!, e[1]!, e[2]!)), is = Math.hypot(m[0]!, m[1]!, m[2]!); if (is > most) hold = most / is; }
    for (let a = 0; a < 3; a++) v[k + a] = m[a]! * hold;
  }
}

/** The 21 points at time t, between reading i and the next one. x and z are again in widths of the picture. */
export function pointsAt({ aspect, t: times, at, v, len }: Path, i: number, t: number): Point[] {
  const next = Math.min(i + 1, times.length - 1), h = times[next]! - times[i]!, k = h > 0 ? Math.min(1, Math.max(0, (t - times[i]!) / h)) : 0;
  const k2 = k * k, k3 = k2 * k, a = 2 * k3 - 3 * k2 + 1, b = (k3 - 2 * k2 + k) * h, c = 3 * k2 - 2 * k3, d = (k3 - k2) * h, out: Point[] = [];
  for (let j = 0; j < JOINTS; j++) {
    const p = i * ROW + j * 3, q = next * ROW + j * 3;
    let x = a * at[p]! + b * v[p]! + c * at[q]! + d * v[q]!, y = a * at[p + 1]! + b * v[p + 1]! + c * at[q + 1]! + d * v[q + 1]!, z = a * at[p + 2]! + b * v[p + 2]! + c * at[q + 2]! + d * v[q + 2]!;
    if (j) {
      // Points that go straight from one pose to the next make a turning finger short on the way. The bone keeps its length.
      const should = len[i * JOINTS + j]! + (len[next * JOINTS + j]! - len[i * JOINTS + j]!) * k, grow = Math.min(1.5, should / (Math.hypot(x, y, z) || 1));
      x *= grow; y *= grow; z *= grow;
    }
    if (j) { const up = out[PARENT[j]!]!; out.push([up[0] + x / aspect, up[1] + y, up[2] + z / aspect]); } else out.push([x / aspect, y, z / aspect]);
  }
  return out;
}

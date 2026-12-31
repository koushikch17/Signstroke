import assert from 'node:assert/strict';
import test from 'node:test';
import type { Point } from '../../contracts/types.ts';
import type { SkinMask } from '../../src/hands/messages.ts';
import { backOnFace, faceSize, growFace, keepFace, pickFaces, trusted } from '../../src/review/face.ts';
import { HEAD, nearHead } from '../../src/review/cutout.ts';

const mask = (width: number, height: number, face: (x: number, y: number) => number): SkinMask => ({ width, height, data: new Uint8Array(width * height), face: Uint8Array.from({ length: width * height }, (_, i) => face(i % width, Math.floor(i / width))) });

test('a face grows by some cells on every side, and not across the edge of the picture', () => {
  const { face } = growFace(mask(9, 7, (x, y) => x === 4 && y === 3 ? 200 : 0), 2);
  assert.equal(face.filter(v => v === 200).length, 25); assert.equal(face[1 * 9 + 2], 200); assert.equal(face[0 * 9 + 4], 0);
  assert.ok(growFace(mask(9, 7, () => 40), 2).face.every(v => v === 0), 'weak noise on an arm does not grow into dark blocks');
  const side = growFace(mask(5, 3, (x, y) => x === 4 && y === 1 ? 90 : 0), 1).face; assert.deepEqual([...side], [0, 0, 0, 90, 90, 0, 0, 0, 90, 90, 0, 0, 0, 90, 90]);
});
test('the face mask nearest in time, and the fullest one: a hand can cover the face in the nearest', () => {
  const seen = [0, 1, 2, 3].map(t => { const skin = mask(4, 4, (x, y) => y < [1, 4, 2, 1][t]! ? 255 : 0); return { t, skin, size: faceSize(skin) }; }), at = (t: number): number[] => pickFaces(seen, t).map(f => f.t);
  assert.deepEqual([at(0), at(1.1), at(9)], [[0, 1], [1], [3, 1]]); assert.deepEqual(pickFaces([], 1), []);
});
test('fingers in front of a face come back, those beside it do not, and nothing pops', () => {
  const left = mask(20, 20, x => x < 10 ? 255 : 0), still = (x: number) => (): Point[] => Array(21).fill([x, .5, 0]);
  assert.deepEqual(backOnFace(still(.2), 1, [left]), [1, 1, 1, 1, 1, 1, 1]); assert.deepEqual(backOnFace(still(.8), 1, [left]), [0, 0, 0, 0, 0, 0, 0]);
  const crossing = (t: number): Point[] => Array(21).fill([t < 1 ? .8 : .2, .5, 0]), shares = [.9, .95, 1].map(t => backOnFace(crossing, t, [left])[1]!);
  assert.ok(shares[0] === 0 && shares[1]! > 0 && shares[1]! < 1 && shares[2] === 1, shares.join());
  assert.deepEqual(backOnFace(still(.2), 1, [mask(20, 20, () => 0), left])[0], 1, 'any of the masks');
});
test('live fingers on a face count only while they are surely where the hand is', () => {
  const size = .2, moving = (speed: number) => (t: number): Point[] => Array.from({ length: 21 }, (_, i): Point => [.3 + speed * size * t, .5 - (i === 0 ? 0 : size), 0]);
  const at = (speed: number, held = 0): number => Math.round(trusted(moving(speed), 1, 1, held) * 100) / 100;
  assert.deepEqual([0, 3, 5, 7, 20].map(s => at(s)), [1, 1, .5, 0, 0]); assert.deepEqual([.025, .05, .2].map(h => at(0, h)), [.5, 0, 0], 'after the last reading the points stand still, the hand does not');
  const starts = (t: number): Point[] => moving(t > 1.02 ? 20 : 0)(t - 1.02); assert.ok(trusted(starts, 1, 1, 0) < .5, 'about to be fast');
});
test('a face mask is kept now and then, or when it shows more of the face', () => {
  const f = (t: number, size: number) => ({ t, size, skin: mask(1, 1, () => 0) });
  assert.equal(keepFace([], f(0, 0)), true); assert.equal(keepFace([f(0, 100)], f(.07, 100)), false); assert.equal(keepFace([f(0, 100)], f(.2, 50)), true); assert.equal(keepFace([f(0, 100)], f(.07, 120)), true);
});
test('the head guess on the stage is the one the margin uses', () => {
  const { x, y, wide, tall, full } = HEAD; assert.equal(nearHead([x, y]), 1); assert.equal(nearHead([x + wide * full * .99, y]), 1);
  assert.equal(nearHead([x + wide * 1.01, y]), 0); assert.equal(nearHead([x, y + tall * 1.01]), 0); assert.ok(nearHead([x, y + tall * .9]) > 0);
});

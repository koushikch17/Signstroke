import type { Hand } from '../../contracts/types.ts';

const HEIGHT = 0.75; // y in units of the picture's width, for 4:3
const between = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, (a[1]! - b[1]!) * HEIGHT);
/** The middle of the palm. */
const middle = ({ points }: Hand): number[] => [0, 1].map(k => [0, 5, 9, 17].reduce((sum, i) => sum + points[i]![k]! / 4, 0));
/** Wrist to middle knuckle. */
const size = ({ points }: Hand): number => between(points[0]!, points[9]!);

/** hands, plus those of a second look at the same frame that are clearly somewhere else. Two at most. */
export function addMissed(hands: readonly Hand[], second: readonly Hand[]): Hand[] {
  const all = [...hands];
  for (const h of second) if (all.length < 2 && all.every(a => between(middle(a), middle(h)) > Math.max(0.1, size(a) / 2))) all.push(h);
  return all;
}

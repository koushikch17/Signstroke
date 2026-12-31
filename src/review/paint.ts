import type { SkinMask } from '../hands/messages.ts';
import { COLORS } from './colors.ts';
import { fingerGaps, handArea, HEAD, MARGIN, marginFor, moveOf, raised, reachSec, softEdge, sweep } from './cutout.ts';
import { backOnFace, trusted } from './face.ts';
import type { ShownHand } from './player.ts';

/** The order in which one picture is drawn: the hands, the face away, then the clip's picture where hands are left. Tested with fake canvases. */
export type Pen = CanvasRenderingContext2D;
/** cut: the result. one: the hand that is made now. part: a piece of it. skin: the masks for that piece. All have the same size. */
export interface Pens { cut: Pen; one: Pen; part: Pen; skin: Pen }
/** A mask as a canvas of its own size. Only its alpha matters. */
export type MaskCanvas = (mask: SkinMask, which: 'body' | 'face') => HTMLCanvasElement;
/** masks: of this very picture or of those on both sides. borrowed: without them, the faces of other moments. step: the time between two readings. */
export interface Scene { hands: readonly ShownHand[]; masks: readonly { t: number; skin: SkinMask }[]; borrowed: readonly SkinMask[]; t: number; step: number; aspect: number }

/** Five fingers, wrist, palm: which parts of the hand area are drawn. */
const ALL = [1, 1, 1, 1, 1, 1, 1], MIDDLE = [0, 0, 0, 0, 0, 1, 1];
/** Near the guessed head without any mask: the fingers alone. */
const FINGERS = [1, 1, 1, 1, 1, 0, 0];

/** Makes a canvas empty and ready for whole, unmoved, unblurred drawing. */
function clean(pen: Pen): void {
  pen.setTransform(1, 0, 0, 1, 0, 0); pen.globalCompositeOperation = 'source-over'; pen.globalAlpha = 1; pen.filter = 'none';
  pen.clearRect(0, 0, pen.canvas.width, pen.canvas.height);
}
/** Takes away the place where a head usually is, and with `all` the whole hand. */
function loseHead(pen: Pen, all: number): void {
  const { width, height } = pen.canvas, round = pen.createRadialGradient(0, 0, HEAD.full, 0, 0, 1);
  round.addColorStop(0, '#000f'); round.addColorStop(1, '#0000');
  pen.setTransform(HEAD.wide * width, 0, 0, HEAD.tall * height, HEAD.x * width, HEAD.y * height);
  pen.fillStyle = round; pen.fillRect(-1, -1, 2, 2); pen.setTransform(1, 0, 0, 1, 0, 0);
  if (all) { pen.globalAlpha = all; pen.fillStyle = COLORS.stage; pen.fillRect(0, 0, width, height); pen.globalAlpha = 1; }
}
function drawHands({ cut, one, part, skin }: Pens, maskCanvas: MaskCanvas, { hands, masks, borrowed, t, step, aspect }: Scene): void {
  const { width, height } = cut.canvas, reach = reachSec(step), away = masks.length ? masks.map(m => m.skin) : borrowed;
  for (const { points, at, opacity, masked, core, lost, onFace, held: since } of hands) {
    const sure = borrowed.length ? trusted(at, t, aspect, since) : 1, poses = sweep(at, t, reach, width), back = masks.length ? onFace : borrowed.length ? backOnFace(at, t, borrowed).map(share => share * sure) : FINGERS;
    /** Puts the hand area on `part`. extra: see handArea. shares: how strong each finger, the wrist and the palm are. */
    const area = (margin: number, extra?: number, shares: readonly number[] = ALL, over = poses): void => {
      clean(part); part.fillStyle = part.strokeStyle = COLORS.stage; part.lineCap = part.lineJoin = 'round';
      const through = (spots: readonly (readonly [number, number])[]): void => { part.beginPath(); for (const [x, y] of spots) part.lineTo(x, y); };
      const areas = over.map(pose => handArea(pose, width, height, margin, extra));
      part.globalAlpha = shares[6] ?? 0;
      if (part.globalAlpha) for (const { palm, edge } of areas) { through(palm); part.closePath(); part.lineWidth = edge; part.fill(); part.stroke(); }
      areas[0]!.lines.forEach((_, n) => {
        part.globalAlpha = shares[n] ?? 0;
        // One path for all poses of a finger: where they lie on each other they do not add up.
        if (part.globalAlpha) { part.beginPath(); for (const { lines } of areas) lines[n]!.through.forEach(([x, y], i) => { if (i) part.lineTo(x, y); else part.moveTo(x, y); }); part.lineWidth = areas[0]!.lines[n]!.width; part.stroke(); }
      });
      part.globalAlpha = 1;
    };
    /** Closes the fingers on the face that lie together, on `part`. */
    const fillGaps = (): void => fingerGaps(points, width, height).forEach(({ through, closed }, n) => {
      part.globalAlpha = closed * Math.min(back[n + 1] ?? 0, back[n + 2] ?? 0);
      if (part.globalAlpha) { part.beginPath(); for (const [x, y] of through) part.lineTo(x, y); part.fill(); }
      part.globalAlpha = 1;
    });
    /** Keeps only what is body skin on `part`. A mask from just before or after moves along with the hand first. */
    const keepSkin = (): void => {
      clean(skin);
      for (const { t: time, skin: mask } of masks) {
        if (masks.length > 1) skin.setTransform(...moveOf(at(time), points, width, height));
        skin.drawImage(maskCanvas(mask, 'body'), 0, 0, width, height);
      }
      part.globalCompositeOperation = 'destination-in'; part.drawImage(skin.canvas, 0, 0);
    };
    /** Puts `part` with a soft edge on `one`. */
    const add = (share = 1): void => { one.globalCompositeOperation = 'source-over'; one.globalAlpha = share; one.filter = `blur(${softEdge(width)}px)`; one.drawImage(part.canvas, 0, 0); one.filter = 'none'; one.globalAlpha = 1; };
    /**
     * Takes the face away from `one`, after the soft edge. A face stays where it is while the hand moves, so these masks do not move.
     * Then the fingers that lie on the face come back, and only a narrow line of each. This is always the last step: no face gets past it.
     */
    const loseFace = (): void => {
      one.globalCompositeOperation = 'destination-out';
      for (const mask of away) one.drawImage(maskCanvas(mask, 'face'), 0, 0, width, height);
      if (!away.length) loseHead(one, raised(points));
      if (back.some(Boolean)) { area(MARGIN.face, 0, back, [points]); if (away.length) fillGaps(); add(); }
    };
    const put = (share: number): void => { cut.globalAlpha = share; cut.globalCompositeOperation = 'lighter'; cut.drawImage(one.canvas, 0, 0); };
    const weight = masks.length ? masked : 0;
    if (weight < 1) { clean(one); area(marginFor(points, step)); add(); loseFace(); put(opacity * (1 - weight)); }
    if (weight > 0) {
      clean(one); area(MARGIN.skin); keepSkin(); add();
      // A mask that fits only partly has holes. The middle of the hand is there all the same, and so is a blurred finger that it does not see.
      if (core) { area(MARGIN.core, 0, MIDDLE); add(core); }
      if (lost.some(Boolean)) { area(MARGIN.tight, 0, lost); add(); }
      loseFace();
      put(opacity * weight);
    }
  }
}

/**
 * The only place where the clip's picture is used. The hands go on `cut` in the colour of the stage, then the picture where they are, as
 * the last step. Whatever goes wrong on the way, the answer is false: nothing to show. True: `cut` holds hands and nothing else.
 */
export function cutHands(pens: Pens, maskCanvas: MaskCanvas, picture: CanvasImageSource, scene: Scene): boolean {
  const { cut } = pens, hands = scene.hands.filter(h => h.opacity > 0);
  try {
    clean(cut);
    if (!hands.length) return false;
    drawHands(pens, maskCanvas, { ...scene, hands });
    cut.globalAlpha = 1; cut.globalCompositeOperation = 'source-in'; cut.drawImage(picture, 0, 0, cut.canvas.width, cut.canvas.height);
    return true;
  } catch {
    try { clean(cut); } catch { /* the answer says it */ }
    return false;
  }
}

// Computer-made clips as films for Chromium's stand-in webcam. Used by shell-harness (scripted keys) and real-run (real keys). Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The replies are the real ones that these clips got. */
export const CLIPS = {
  ordinary: { file: 'samples/ordinary.mp4', reply: 'samples/ordinary.reply.json', meant: 'I finished work. I am going home now.', sec: 2.425 },
  serious: { file: 'samples/serious.mp4', reply: 'samples/serious.reply.json', meant: 'Please keep this private. I am leaving my job.', sec: 3.2 },
  coffee: { file: 'test/e2e/clips/coffee.mp4', reply: 'test/e2e/clips/coffee.reply.json', meant: 'The coffee is ready. Come join us.', sec: 2.475 },
};
const LEAD = 1.5;

/**
 * A still start, the clip, a still end, with a little noise as every webcam has. Below the chin the still parts are black: the hands are down then.
 * plan is for the Electron side. replies is for startFake.
 */
export function film(id, folder, { times = 1, real = false } = {}) {
  const c = CLIPS[id]; if (!c) throw new Error(`no clip ${id}. Use: ${Object.keys(CLIPS).join(', ')}`);
  if (!existsSync(c.file)) { console.error(`SKIPPED: ${c.file} is not in this copy. Sign-Speak has not said yet whether the clips may be public.`); process.exit(1); } // 1: nothing was tested, so it must not count as a pass
  const camera = join(folder, `${id}.mjpeg`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', c.file, '-an', '-vf', `fps=30,scale=-2:480,crop=640:480,tpad=start_duration=${LEAD}:start_mode=clone:stop_duration=8:stop_mode=clone,drawbox=y=215:h=265:color=black:t=fill:enable='lt(t,${LEAD})+gt(t,${LEAD + c.sec})',noise=alls=6:allf=t`, '-pix_fmt', 'yuvj420p', '-q:v', '3', '-f', 'mjpeg', camera]);
  return { replies: { [id]: { ...JSON.parse(readFileSync(c.reply, 'utf8')), status: 'completed' } }, plan: { id, camera, meant: c.meant, recordMs: Math.round((LEAD + c.sec + 0.2) * 1000), times, real } };
}

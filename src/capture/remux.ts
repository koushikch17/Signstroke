import { BufferSource, BufferTarget, Conversion, Input, MP4, Mp4OutputFormat, Output } from 'mediabunny';

export interface Remuxed { bytes: Uint8Array<ArrayBuffer>; durationSec: number; width: number; height: number }

/** The recorder writes a fragmented MP4. This copies the same video into a plain one, in memory only. Throws if it cannot. */
export async function remux(recorded: ArrayBuffer): Promise<Remuxed> {
  const input = new Input({ formats: [MP4], source: new BufferSource(recorded) });
  try {
    const target = new BufferTarget(), output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const conversion = await Conversion.init({ input, output, showWarnings: false });
    if (!conversion.isValid) throw new Error('bad_clip');
    await conversion.execute();
    if (!target.buffer) throw new Error('bad_clip');
    return { bytes: new Uint8Array(target.buffer), ...await describe(target.buffer) };
  } finally { input.dispose(); }
}

/** Reads the finished file back, so the numbers describe what is really sent. */
async function describe(file: ArrayBuffer): Promise<Omit<Remuxed, 'bytes'>> {
  const input = new Input({ formats: [MP4], source: new BufferSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('bad_clip');
    const [end, width, height] = await Promise.all([track.computeDuration(), track.getDisplayWidth(), track.getDisplayHeight()]);
    return { durationSec: end - Math.max(0, await track.getFirstTimestamp()), width, height };
  } finally { input.dispose(); }
}

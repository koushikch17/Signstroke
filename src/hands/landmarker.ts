// Hand points from MediaPipe. The page loads this file lazily; the worker bundles it.
import { HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import type { Hand } from '../../contracts/types.ts';

/** Only these two files are shipped, so do not let MediaPipe choose a variant. */
export const wasmFiles = (mediapipe: string): { wasmLoaderPath: string; wasmBinaryPath: string } =>
  ({ wasmLoaderPath: `${mediapipe}/vision_wasm_internal.js`, wasmBinaryPath: `${mediapipe}/vision_wasm_internal.wasm` });

export async function fetchModel(url: string): Promise<Uint8Array> {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`model not found (${reply.status})`);
  return new Uint8Array(await reply.arrayBuffer());
}

/** Needs WebGL even on the CPU. Rejects here, not on the first real frame, when that is missing. With a canvas it runs on the GPU. IMAGE: every picture is looked at afresh, with detect. */
export async function openLandmarker(mediapipe: string, model: string, canvas?: OffscreenCanvas, runningMode: 'VIDEO' | 'IMAGE' = 'VIDEO'): Promise<HandLandmarker> {
  const landmarker = await HandLandmarker.createFromOptions(wasmFiles(mediapipe), {
    baseOptions: { modelAssetBuffer: await fetchModel(model), delegate: canvas ? 'GPU' : 'CPU' }, ...(canvas && { canvas }),
    runningMode, numHands: 2,
  });
  const blank = new ImageData(64, 64);
  try { if (runningMode === 'VIDEO') landmarker.detectForVideo(blank, 0); else landmarker.detect(blank); } catch (e) { landmarker.close(); throw e; }
  return landmarker;
}

/** MediaPipe's Left is the person's own left hand on an unmirrored picture. Do not swap it. */
export const toHands = (r: HandLandmarkerResult): Hand[] => r.landmarks.map((points, i) => {
  const side = r.handedness[i]?.[0];
  return { side: side?.categoryName === 'Left' ? 'L' : 'R', score: side?.score ?? 0, points: points.map(p => [p.x, p.y, p.z]) };
});

// Body-skin and face-skin masks of a frame, from one run of the model, on the GPU. Only the worker uses this. On the CPU the model is far too slow.
import { ImageSegmenter } from '@mediapipe/tasks-vision';
import { gpuCanvas } from './gpu.ts';
import { fetchModel, wasmFiles } from './landmarker.ts';
import type { SkinMask } from './messages.ts';

const SIZE = 256;     // the model's own size
const CLASSES = [2, 3]; // body skin, face skin. The others: 0 background, 1 hair, 4 clothes, 5 other

/** read throws when this one frame has no mask. clock must rise. */
export interface SkinReader { read(picture: CanvasImageSource, clock: number): SkinMask }

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }`;
// Four mask values in one RGBA pixel: one byte each, and a format every driver can read back.
const FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D mask;
out vec4 four;
float at(int i) { return texelFetch(mask, ivec2(int(gl_FragCoord.x) * 4 + i, int(gl_FragCoord.y) % ${SIZE}), 0).r; }
void main() { four = vec4(at(0), at(1), at(2), at(3)); }`;

/** Draws the mask textures into bytes, one below the other, in MediaPipe's own WebGL context, and leaves that context's bindings empty. */
function packer(gl: WebGL2RenderingContext): { pack(masks: WebGLTexture[]): void; unpack(): Uint8Array<ArrayBuffer>[] } {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('mask shader failed');
  const points = gl.createVertexArray(), target = gl.createFramebuffer(), color = gl.createRenderbuffer(), nearest = gl.createSampler(), bytes = gl.createBuffer();
  gl.samplerParameteri(nearest, gl.TEXTURE_MIN_FILTER, gl.NEAREST); // a float texture reads as 0 with a linear filter on some drivers
  gl.samplerParameteri(nearest, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindRenderbuffer(gl.RENDERBUFFER, color);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, SIZE / 4, SIZE * CLASSES.length);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, bytes);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, SIZE * SIZE * CLASSES.length, gl.STREAM_READ);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  return {
    pack(masks) {
      while (gl.getError() && !gl.isContextLost()); // forget MediaPipe's own errors, so the check after reading is about these masks
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      for (const off of [gl.BLEND, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST]) gl.disable(off);
      gl.useProgram(program); gl.bindVertexArray(points);
      gl.activeTexture(gl.TEXTURE0); gl.bindSampler(0, nearest);
      masks.forEach((mask, i) => {
        gl.viewport(0, SIZE * i, SIZE / 4, SIZE);
        gl.bindTexture(gl.TEXTURE_2D, mask);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      });
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, bytes);
      gl.readPixels(0, 0, SIZE / 4, SIZE * CLASSES.length, gl.RGBA, gl.UNSIGNED_BYTE, 0); // into a buffer: one byte a pixel instead of MediaPipe's four floats
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindSampler(0, null); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindVertexArray(null); gl.useProgram(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    unpack() {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, bytes);
      const all = CLASSES.map((_, i) => {
        const one = new Uint8Array(SIZE * SIZE);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, SIZE * SIZE * i, one);
        return one;
      });
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      return all;
    },
  };
}

/** Rejects when there is no real GPU or the model does not load. The caller then goes on without skin. */
export async function openSkin(mediapipe: string, model: string): Promise<SkinReader> {
  const gpu = gpuCanvas(SIZE, SIZE);
  if (!gpu) throw new Error('no real GPU');
  const { canvas, gl } = gpu;
  const segmenter = await ImageSegmenter.createFromOptions(wasmFiles(mediapipe), {
    baseOptions: { modelAssetBuffer: await fetchModel(model), delegate: 'GPU' }, canvas,
    runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false,
  });
  const small = new OffscreenCanvas(SIZE, SIZE), pen = small.getContext('2d'), { pack, unpack } = packer(gl);
  if (!pen) throw new Error('no canvas');
  const skin: SkinReader = {
    read(picture, clock) {
      pen.drawImage(picture, 0, 0, SIZE, SIZE);
      let packed = false;
      segmenter.segmentForVideo(small, clock, result => {
        const masks = CLASSES.flatMap(c => result.confidenceMasks?.[c] ?? []);
        if (masks.length === CLASSES.length && masks.every(m => m.width === SIZE && m.height === SIZE)) { pack(masks.map(m => m.getAsWebGLTexture())); packed = true; }
        result.close(); // closes every mask
      });
      const [data, face] = packed ? unpack() : [];
      // A lost context reads as zeros, which would hide the hands.
      if (!data || !face || gl.isContextLost() || gl.getError()) throw new Error('no mask');
      return { width: SIZE, height: SIZE, data, face };
    },
  };
  try { skin.read(small, 0); } catch (e) { segmenter.close(); throw e; } // the first run compiles the shaders
  return skin;
}

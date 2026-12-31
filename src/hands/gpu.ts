const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
const FAILURES = 3, CLIP_LENGTHS = 3;

/** A canvas with WebGL on a real GPU, or null. A software renderer is slower than MediaPipe's own CPU path. */
export function gpuCanvas(width: number, height: number): { canvas: OffscreenCanvas; gl: WebGL2RenderingContext } | null {
  const canvas = new OffscreenCanvas(width, height), gl = canvas.getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  return gl && !(info && SOFTWARE.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)))) ? { canvas, gl } : null;
}

/** Call after each mask with its time and whether it worked. False: stop making masks, they keep failing or took three times the clip's length in all. */
export function createPace(clipMs: number): (ms: number, ok: boolean) => boolean {
  let failed = 0, total = 0;
  return (ms, ok) => {
    failed = ok ? 0 : failed + 1;
    total += ms;
    return failed < FAILURES && total <= clipMs * CLIP_LENGTHS;
  };
}

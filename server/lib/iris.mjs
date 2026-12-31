// The rules of contracts/iris.ts, written again because the deployed server cannot import it.
// server/test/units.check.mjs compares both. Change them together.
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

export function fromIris(raw) {
  if (!isObj(raw)) return { status: 'failed', code: 'server' };
  if (raw.status === 'queued' || raw.status === 'in_progress') return { status: 'working' };
  if (raw.status !== 'completed') {
    const unreadable = raw.status === 'failed' && isObj(raw.error) && raw.error.code === 'processing_failed';
    return { status: 'failed', code: unreadable ? 'bad_clip' : 'server' };
  }
  const c = raw.confidence, segments = [];
  for (const s of Array.isArray(raw.segments) ? raw.segments : []) {
    if (!isObj(s) || typeof s.text !== 'string' || !s.text.trim()) continue;
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end < s.start) continue;
    segments.push({ start: s.start, end: s.end, text: s.text });
  }
  return {
    status: 'done',
    translation: {
      text: typeof raw.text === 'string' ? raw.text : '',
      confidence: typeof c === 'number' && c >= 0 && c <= 1 ? c : null,
      segments,
      model: typeof raw.model === 'string' ? raw.model : '',
    },
  };
}

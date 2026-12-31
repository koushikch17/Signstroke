// A stand-in for Sign-Speak on 127.0.0.1, for tests and dev.mjs. It is strict where the real one is documented as strict:
// keys see only their own files and jobs, `purpose` comes before `file`, and an old idempotency key repeats its old answer.
// Its reply shapes are partly guesses; server/test does not prove anything about the real service.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

export const fixture = name => JSON.parse(readFileSync(new URL(`../../contracts/fixtures/${name}.json`, import.meta.url), 'utf8'));

/**
 * state can be changed while it runs:
 *   reply     the finished job, a fixture        pending   reads that answer in_progress first
 *   notReady  creates that answer 409            hang      'delete' never answers
 *   lose      'create' does its work, but the answer is lost, once
 *   fail      [{ on, status, code, retryAfter, text }], used up one by one. on: upload, create, read, delete
 */
export async function startSignSpeak({ keys, reply = fixture('normal'), pending = 0 }) {
  const state = { reply, pending, notReady: 0, hang: '', lose: '', fail: [], calls: [], files: new Map(), jobs: new Map() };
  const once = new Map();
  let made = 0;

  async function answer(q, body) {
    const path = q.url.replace(/^\/v1/, ''), owner = /^Bearer (.+)$/.exec(q.headers.authorization ?? '')?.[1];
    const on = q.method === 'DELETE' ? 'delete' : q.method === 'GET' ? 'read' : path === '/files' ? 'upload' : 'create';
    const idem = q.headers['idempotency-key'] ?? null;
    state.calls.push({ on, path, owner, idem });
    const no = (status, code, retryAfter) => ({ status, body: { error: { code, message: 'private upstream words' } }, retryAfter });
    if (!keys.includes(owner)) return no(401, 'invalid_api_key');
    const at = state.fail.findIndex(f => f.on === on);
    if (at >= 0) { const [f] = state.fail.splice(at, 1); return f.text === undefined ? no(f.status, f.code, f.retryAfter) : { status: f.status, text: f.text }; }
    if (state.hang === on) return null;

    if (on === 'upload') {
      const form = [...await new Response(body, { headers: { 'content-type': q.headers['content-type'] ?? '' } }).formData()];
      if (form.map(([name]) => name).join() !== 'purpose,file' || form[0][1] !== 'input') return no(422, 'invalid_request');
      const id = `file_${++made}`;
      state.files.set(id, { owner, bytes: form[1][1].size, type: form[1][1].type });
      return { status: 201, body: { id, object: 'file', status: 'processing' } };
    }
    if (on === 'create') {
      const slot = `${owner} ${idem}`, text = body.toString(), old = idem && once.get(slot);
      if (old) return old.text === text ? old.answer : no(409, 'idempotency_conflict');
      const keep = value => { if (idem) once.set(slot, { text, answer: value }); return value; };
      const ask = JSON.parse(text);
      if (path !== '/sign/translations' || ask.model !== 'iris.5.glance' || ask.response_format !== 'json' || Object.keys(ask.input).join() !== 'file_id') return keep(no(422, 'invalid_request'));
      if (state.files.get(ask.input.file_id)?.owner !== owner) return keep(no(404, 'not_found'));
      if (state.notReady > 0) { state.notReady--; return keep(no(409, 'file_not_ready')); }
      const id = `slrtx_${++made}`;
      state.jobs.set(id, { owner, reads: state.pending });
      return keep({ status: 202, body: { id, object: 'sign.translation', status: 'queued' } });
    }
    const [, kind, id] = /^\/(files|sign\/translations)\/([^/]+)$/.exec(path) ?? [];
    if (on === 'delete') {
      if (kind !== 'files' || state.files.get(id)?.owner !== owner) return no(404, 'not_found');
      state.files.delete(id);
      return { status: 200, body: { id, deleted: true } };
    }
    const job = state.jobs.get(id);
    if (job?.owner !== owner) return no(404, 'not_found');
    if (job.reads > 0) { job.reads--; return { status: 200, body: { id, object: 'sign.translation', status: 'in_progress', text: null } }; }
    return { status: 200, body: { ...state.reply, id } };
  }

  const server = createServer(async (q, r) => {
    const parts = [];
    for await (const part of q) parts.push(part);
    let out;
    try { out = await answer(q, Buffer.concat(parts)); } catch { out = { status: 500, body: { error: { code: 'internal_error' } } }; }
    if (!out) return; // hangs until the caller gives up
    if (state.lose && state.lose === state.calls.at(-1).on) { state.lose = ''; r.destroy(); return; }
    r.writeHead(out.status, { 'content-type': 'application/json', ...(out.retryAfter ? { 'retry-after': out.retryAfter } : {}) });
    r.end(out.text ?? JSON.stringify(out.body));
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return { state, base: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}

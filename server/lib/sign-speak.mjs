// The only file that talks to Sign-Speak. One client per request: one key, one deadline.
import { errorCode, fromSignSpeak, noAnswer } from './failure.mjs';

export const MODEL = 'iris.5.glance';
const UPLOAD_MS = 30_000, CREATE_MS = 15_000, DELETE_MS = 3_000;
const READ_MS = 10_000; // the app waits 15 s for a status, and a delete may follow the read

const idOf = body => {
  // It goes into an address later, so nothing but plain characters.
  if (typeof body?.id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(body.id)) throw noAnswer();
  return body.id;
};
const seconds = header => (/^\d{1,5}$/.test(header ?? '') && Number(header) > 0 ? Number(header) : undefined);

/** until: the moment all calls of this request must be over. */
export function createSignSpeak({ base, key, fetch, now, until }) {
  async function call(method, path, { limit, headers, body }) {
    const ms = Math.min(limit, until - now());
    if (ms <= 0) throw noAnswer();
    let answer, text;
    try {
      answer = await fetch(base + path, {
        method, body, headers: { authorization: `Bearer ${key}`, ...headers },
        redirect: 'error', // our key goes to this address only
        signal: AbortSignal.timeout(Math.ceil(ms)),
      });
      text = await answer.text();
    } catch { throw noAnswer(); }
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    if (!answer.ok) throw fromSignSpeak(answer.status, errorCode(json), seconds(answer.headers.get('retry-after')));
    return json;
  }

  return {
    async upload(bytes) {
      const form = new FormData();
      form.append('purpose', 'input'); // Sign-Speak wants it before the file
      form.append('file', new Blob([bytes], { type: 'video/mp4' }), 'clip.mp4');
      return idOf(await call('POST', '/files', { limit: UPLOAD_MS, body: form }));
    },
    async create(file, idempotencyKey) {
      return idOf(await call('POST', '/sign/translations', {
        limit: CREATE_MS,
        headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
        body: JSON.stringify({ model: MODEL, input: { file_id: file }, response_format: 'json' }),
      }));
    },
    async read(job) {
      const body = await call('GET', `/sign/translations/${job}`, { limit: READ_MS });
      if (typeof body !== 'object' || body === null) throw noAnswer(); // unreadable is not "failed": the job may still be fine
      return body;
    },
    /** Never throws: a file that stays must not cost the user the text. */
    async remove(file) {
      try { await call('DELETE', `/files/${file}`, { limit: DELETE_MS }); } catch { /* it expires there by itself */ }
    },
  };
}

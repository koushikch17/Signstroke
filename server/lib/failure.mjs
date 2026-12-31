// Every error the app can see. The message is only the code, so nothing private can travel in it.
export class Failure extends Error {
  constructor(http, code, retryAfter) { super(code); this.http = http; this.code = code; this.retryAfter = retryAfter; }
}
export const unauthorised = () => new Failure(401, 'unauthorised');
export const badClip = (http = 422) => new Failure(http, 'bad_clip');
export const busy = retryAfter => new Failure(503, 'busy', retryAfter);
export const broken = () => new Failure(502, 'server');

/** No answer, or one nobody can read: a job may have been made. */
export const noAnswer = () => Object.assign(broken(), { unclear: true });

/** Sign-Speak's answer turned into ours. */
export function fromSignSpeak(status, code, retryAfter) {
  if (status === 402 || (status === 429 && code === 'quota_exceeded')) return new Failure(402, 'no_credit');
  if (status === 429 || (status === 503 && code === 'overloaded')) return busy(retryAfter);
  if (status === 503) return Object.assign(busy(retryAfter), { unclear: true }); // from something in between: a job may have been made
  if (status === 413 || status === 422) return badClip(status);
  const failure = broken(); // also 401: our key is wrong, not the user's token
  failure.notReady = status === 409 && code === 'file_not_ready';
  failure.conflict = status === 409 && !failure.notReady; // this key was used for another file
  failure.unclear = !failure.notReady && (status >= 500 || status === 409); // a job may have been made
  return failure;
}

/** The documents we have do not show the shape of an error body, so read the likely ones. */
export function errorCode(body) {
  const code = body?.error?.code ?? body?.code ?? body?.error;
  return typeof code === 'string' ? code : '';
}

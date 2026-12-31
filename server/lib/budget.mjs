// Only for dev.mjs --real. Sits between the server and Sign-Speak so that a test on this laptop cannot spend more than allowed.
import { errorCode } from './failure.mjs';

const refuse = (status, code) => new Response(JSON.stringify({ error: { code } }), { status });

/** max: jobs that may be made. Counted when the request leaves: one without an answer may be billed too.
 * A clear "file not ready" gives the count back, so all creates together have a limit too: seven for each job.
 * Uploads are counted the same way, so many clips at once cannot all be sent. */
export function withBudget({ fetch, max, say = () => {} }) {
  let used = 0, sent = 0, uploads = 0, uploadsSent = 0, stopped = false;
  return async (address, init) => {
    const spends = init.method === 'POST', creates = spends && new URL(address).pathname.endsWith('/sign/translations'), sends = spends && !creates;
    if (spends && stopped) return refuse(402, 'insufficient_credits');
    if (spends && (used >= max || sent >= 7 * max)) return refuse(503, 'overloaded'); // the server says busy
    if (sends && (uploads >= max || uploadsSent >= 5 * max)) return refuse(503, 'overloaded');
    if (creates) { used++; sent++; }
    if (sends) { uploads++; uploadsSent++; }
    const answer = await fetch(address, init);
    let code = '';
    if (!answer.ok) { try { code = errorCode(await answer.clone().json()); } catch { /* unreadable counts as unknown */ } }
    if (sends && !answer.ok) uploads--;
    if (creates && answer.status === 409 && code === 'file_not_ready') used--; // a clear no: nothing was made
    else if (creates) say(`budget: ${used} of ${max} translations used`);
    if (!stopped && (answer.status === 402 || (answer.status === 429 && code !== 'rate_limited'))) {
      stopped = true;
      say('budget: billing or quota error, no more uploads or translations until a restart');
    }
    return answer;
  };
}

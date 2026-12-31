// Sealed notes: the app carries them, only we can make them. This is why the server needs no database.
// They are signed, not hidden. A purpose is part of the signature, so a token is never accepted as a handle.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const MAX = 1024;
const sign = (secret, text) => createHmac('sha256', secret).update(text).digest('base64url');

export function seal(secret, purpose, data) {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}~${sign(secret, `${purpose}.${body}`)}`;
}

/** The data, or null when it is changed, made for something else, or past its `exp`. now = 0 accepts an old one. */
export function open(secret, purpose, sealed, now) {
  if (typeof sealed !== 'string' || sealed.length > MAX) return null;
  const parts = sealed.split('~');
  if (parts.length !== 2) return null;
  const given = Buffer.from(parts[1]), right = Buffer.from(sign(secret, `${purpose}.${parts[0]}`));
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    return typeof data.exp === 'number' && data.exp > now ? data : null;
  } catch { return null; }
}

export const sha256 = data => createHash('sha256').update(data).digest('hex');
/** Digests have one length, so the comparison gives away neither the length nor the place of the first difference. */
export const sameText = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** Same install, clip and client key: same key at Sign-Speak, so a repeat cannot be billed twice. */
export const upstreamKey = (secret, install, clientKey, bodyHash) => createHmac('sha256', secret).update(`upstream.${install}.${clientKey}.${bodyHash}`).digest('hex');

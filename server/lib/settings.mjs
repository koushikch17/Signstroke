// Reads the settings. Never says which one is missing: that would tell a stranger about our setup.
export const SIGN_SPEAK = 'https://api.sign-speak.com/v1';

/** null when anything is missing. */
export function readSettings(env) {
  const get = name => (env[name] ?? '').trim();
  const user = get('SIGN_SPEAK_KEY_USERS'), judge = get('SIGN_SPEAK_KEY_JUDGES'), code = get('JUDGE_CODE'), secret = get('SIGNSTROKE_SIGNING_SECRET');
  if (!user || !judge || !code || secret.length < 32) return null;
  // In production nobody can point our keys at another address.
  const other = get('VERCEL_ENV') === 'production' ? '' : get('SIGN_SPEAK_BASE_URL');
  return { keys: { user, judge }, code, secret, base: (other || SIGN_SPEAK).replace(/\/+$/, '') };
}

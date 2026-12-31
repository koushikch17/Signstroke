/** The production address of our server, with no slash at the end. */
export const API_BASE = 'https://signstroke-theta.vercel.app';

/** The address to use. --api=<url> works only when the app is not packaged. */
export function apiBase(argv: readonly string[], packaged: boolean): string {
  const flag = packaged ? undefined : argv.find(a => a.startsWith('--api='))?.slice(6);
  return (flag ?? API_BASE).replace(/\/+$/, '');
}

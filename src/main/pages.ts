import { net, protocol, type BrowserWindowConstructorOptions } from 'electron';
import { join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export type PageName = 'pill' | 'review' | 'welcome';
const root = join(__dirname, '..', 'ui');

/** Call before app is ready. MediaPipe cannot fetch its files from file://. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
}
/** Call once after app is ready. Serves only files inside dist/ui. */
export function servePages(): void {
  protocol.handle('app', async request => {
    const url = new URL(request.url), file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (url.host !== 'ui' || !file.startsWith(root + sep)) return new Response('', { status: 404 });
    try { return await net.fetch(pathToFileURL(file).toString()); } catch { return new Response('', { status: 404 }); }
  });
}
export const pageUrl = (name: PageName): string => `app://ui/${name}/index.html`;
/** Every window uses these. */
export const webPreferences: BrowserWindowConstructorOptions['webPreferences'] = {
  preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false,
};

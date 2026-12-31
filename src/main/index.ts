import { app, BrowserWindow, ipcMain, session } from 'electron';
import { LIMITS } from '../../contracts/limits.ts';
import type { Settings } from '../../contracts/types.ts';
import { pageUrl, registerScheme, servePages, webPreferences, type PageName } from './pages.ts';

// Starter only. S2 builds the real main process here. --smoke opens all three pages once and quits.
registerScheme();
app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // hand tracking needs WebGL, even on a PC without a graphics chip
const smoke = process.argv.includes('--smoke');

async function start(): Promise<void> {
  servePages();
  session.defaultSession.setPermissionRequestHandler((_page, _permission, answer) => answer(false)); // S2 allows the camera for the pill only
  const settings: Settings = { trigger: LIMITS.defaultTrigger, consentAt: null, startAtLogin: false };
  ipcMain.handle('settings:get', () => settings);
  const names: PageName[] = smoke ? ['pill', 'review', 'welcome'] : ['pill'];
  for (const name of names) {
    const w = new BrowserWindow({ show: false, webPreferences });
    await w.loadURL(pageUrl(name));
    const ready: unknown = await w.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 50 && document.documentElement.dataset.ready !== 'yes'; i++) await new Promise(r => setTimeout(r, 100));
      return document.documentElement.dataset.ready === 'yes' && (await window.signstroke.call('settings:get')).trigger;
    })()`);
    if (ready !== LIMITS.defaultTrigger) throw new Error(`${name} page did not start`);
    console.log(`${name} ready`);
  }
  console.log('app ready');
  if (smoke) app.exit(0);
}

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(start).catch(e => { console.error(e); app.exit(1); });

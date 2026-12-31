// What the tray shows. Electron types only: app.ts makes the real tray from this.
import type { MenuItemConstructorOptions } from 'electron';
import type { SampleId, Settings, Trigger } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { menu, type Ctx } from './machine.ts';

/** A click, before the shell adds which window has the focus. */
export type TrayEvent =
  | { type: 'hotkey' } | { type: 'cancel' } | { type: 'sample'; sample: SampleId }
  | { type: 'tray'; item: 'insert_here' | 'copy_last' | 'check_last' | 'restart_keys' } | { type: 'settings:set'; patch: Partial<Settings> };

export function trayTemplate(o: { ctx: Ctx; samples: readonly SampleId[]; send(e: TrayEvent): void; open(): void; quit(): void }): MenuItemConstructorOptions[] {
  const { ctx, samples, send } = o, W = WORDS.tray, can = menu(ctx), line: MenuItemConstructorOptions = { type: 'separator' };
  const item = (label: string, enabled: boolean, e: TrayEvent): MenuItemConstructorOptions => ({ label, enabled, click: () => { send(e); } });
  const trigger = (label: string, t: Trigger): MenuItemConstructorOptions => ({ label, type: 'radio', checked: ctx.settings.trigger === t, click: () => { send({ type: 'settings:set', patch: { trigger: t } }); } });
  return [
    can.stop ? item(W.stop, true, { type: 'hotkey' }) : item(W.start, can.start, { type: 'hotkey' }),
    item(W.cancel, can.cancel, { type: 'cancel' }),
    { label: W.sample, enabled: can.sample, visible: samples.length > 0, submenu: samples.map(s => item(WORDS.welcome.samples[s], can.sample, { type: 'sample', sample: s })) },
    line,
    item(W.insertHere, can.insertHere, { type: 'tray', item: 'insert_here' }),
    item(W.copyLast, can.copyLast, { type: 'tray', item: 'copy_last' }),
    item(W.checkLast, can.checkLast, { type: 'tray', item: 'check_last' }),
    line,
    { label: W.shortcut, submenu: [trigger(W.shortcutWin, 'win'), trigger(W.shortcutSpace, 'space')] },
    { label: W.startAtLogin, type: 'checkbox', checked: ctx.settings.startAtLogin, click: () => { send({ type: 'settings:set', patch: { startAtLogin: !ctx.settings.startAtLogin } }); } },
    item(W.withdraw, ctx.settings.consentAt !== null, { type: 'settings:set', patch: { consentAt: null } }),
    item(W.restart, can.restart, { type: 'tray', item: 'restart_keys' }),
    line,
    { label: W.open, click: () => { o.open(); } },
    { label: W.quit, click: () => { o.quit(); } },
  ];
}

/** A blue disc with a white rim and a white text cursor. The rim keeps it readable on a dark and on a light taskbar. BGRA, premultiplied. */
export function iconPixels(size: number): Buffer {
  const out = Buffer.alloc(size * size * 4), fine = 4, n = fine * fine;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let white = 0, blue = 0;
    for (let i = 0; i < n; i++) {
      const u = ((x + (i % fine + 0.5) / fine) / size) * 2 - 1, v = ((y + (Math.floor(i / fine) + 0.5) / fine) / size) * 2 - 1, r = Math.hypot(u, v), a = Math.abs(u), b = Math.abs(v);
      if (r > 0.98) continue;
      if (r > 0.82 || (a < 0.09 && b < 0.5) || (a < 0.3 && b > 0.42 && b < 0.56)) white++; else blue++;
    }
    const at = (y * size + x) * 4, mix = (c: number): number => Math.round((white * 255 + blue * c) / n);
    out[at] = mix(0xd8); out[at + 1] = mix(0x4e); out[at + 2] = mix(0x1d); out[at + 3] = Math.round(((white + blue) * 255) / n);
  }
  return out;
}

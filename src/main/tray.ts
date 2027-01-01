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

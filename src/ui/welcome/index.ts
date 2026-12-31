import './style.css';
import type { Settings } from '../../../contracts/types.ts';
import { root } from '../root.ts';
import { readSamples } from './logic.ts';
import { mountWelcome } from './mount.ts';

// The welcome window's host page. It only passes things on: main decides and saves.
const api = window.signstroke;
const quiet = (p: Promise<unknown>): void => { p.catch(() => { /* main is closing */ }); };
const close = (): Promise<void> => api.call('welcome:close', undefined);
const readSettings = (): Promise<Settings> => api.call('settings:get', undefined);
const [samples, settings] = await Promise.all([
  fetch('/samples/manifest.json').then(r => r.json() as Promise<unknown>).then(readSamples, () => []),
  readSettings().catch(() => null),
]);
mountWelcome(root(), {
  samples,
  onAgree: () => { quiet(api.call('settings:set', { consentAt: new Date().toISOString() }).then(s => { if (s.consentAt) return close(); })); }, // main writes its own time
  onNotNow: () => { quiet(close()); },
  onSample: sample => { quiet(api.call('sample:start', { sample })); },
  onJudgeCode: code => api.call('judge:code', { code }),
}, {
  settings, readSettings,
  onSettings: patch => api.call('settings:set', patch),
  onPractice: fill => api.on('practice:insert', ({ text }) => { fill(text); }),
});
document.documentElement.dataset.ready = 'yes';

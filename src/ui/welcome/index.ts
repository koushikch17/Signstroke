import './style.css';
import type { Sample } from '../../../contracts/types.ts';
import { root } from '../root.ts';
import { mountWelcome } from './mount.ts';

const api = window.signstroke;
const samples = await fetch('/samples/manifest.json').then(r => r.json() as Promise<Sample[]>).catch((): Sample[] => []);
mountWelcome(root(), {
  samples,
  onAgree: () => { void api.call('settings:set', { consentAt: new Date().toISOString() }).then(() => api.call('welcome:close', undefined)); },
  onNotNow: () => { void api.call('welcome:close', undefined); },
  onSample: sample => { void api.call('sample:start', { sample }); },
  onJudgeCode: code => api.call('judge:code', { code }),
});
document.documentElement.dataset.ready = 'yes';

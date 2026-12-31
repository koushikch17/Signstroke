import type { Notice, NoticeAction } from '../../../contracts/ipc.ts';
import type { State, Trigger } from '../../../contracts/types.ts';
import { WORDS } from '../../../contracts/words.ts';

export interface Model {
  state: State; notice?: Notice | undefined; label?: string | undefined; trigger: Trigger; sample: boolean;
  /** Set while we are about to stop by ourselves. */
  secondsLeft: number | null; nearLimit: boolean; framing: boolean;
}
export interface View { text: string; detail: string; label: string; actions: NoticeAction[]; sign: 'none' | 'busy' | 'recording' | 'playing' }

/** What the pill shows. The only place that picks its words. */
export function view(m: Model): View {
  const out: View = { text: '', detail: '', label: m.label ?? '', actions: m.notice?.actions.slice(0, 3) ?? [], sign: 'none' };
  if (m.sample && (m.state === 'preparing' || m.state === 'recording')) out.label ||= WORDS.labels.sample;
  if (m.state === 'preparing') { out.text = WORDS.pill.preparing; out.sign = 'busy'; }
  if (m.state === 'recording') {
    out.sign = m.sample ? 'playing' : 'recording';
    const line = m.notice?.text; // main knows which key works now
    out.text = m.sample ? line ?? WORDS.pill.skip(m.trigger)
      : m.secondsLeft !== null ? WORDS.pill.stoppingIn(m.secondsLeft)
      : m.nearLimit ? WORDS.pill.nearLimit
      : m.framing ? WORDS.pill.framing
      : line ?? WORDS.pill.recording(m.trigger);
  }
  if (m.state === 'translating' || m.state === 'typing') { out.text = WORDS.pill.translating; out.sign = 'busy'; }
  if (m.notice && (m.state === 'notice' || m.state === 'translating')) {
    out.text = m.notice.text; out.detail = m.notice.detail ?? '';
  }
  return out;
}

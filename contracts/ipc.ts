import type {
  CaptureError, CaptureFacts, Clip, Decision, HandFrame, InsertResult, SampleId, Settings, Source, State, StopReason, Target, Translation,
} from './types.ts';

export type NoticeAction =
  | 'copy' | 'check_last' | 'insert_here' | 'try_again' | 'discard' | 'open_camera_settings' | 'restart_keys' | 'cancel' | 'recorded_sample';
/** detail: the English, only on notices that did not type it. */
export interface Notice { text: string; detail?: string; actions: NoticeAction[] }

/** Window to main. Always answered. Main checks that the right window is calling. */
export interface Calls {
  // pill
  'capture:live': { in: { id: number }; out: void };
  'capture:autostop': { in: { id: number; reason: StopReason }; out: void }; // recording has stopped; capture:done follows
  'capture:done': { in: { id: number; clip: Clip; facts: CaptureFacts; frames: HandFrame[] }; out: void };
  'capture:hands': { in: { id: number; frames: HandFrame[]; last: boolean }; out: void }; // after capture:done, while the answer is awaited: the next frames read from the clip, with masks. last: the clip ends here
  'capture:failed': { in: { id: number; code: CaptureError }; out: void };
  'notice:action': { in: { action: NoticeAction }; out: void };
  // review
  'review:type': { in: { id: number; text: string }; out: InsertResult };
  'review:copy': { in: { id: number; text: string }; out: void };
  'review:again': { in: { id: number }; out: void };
  'review:discard': { in: { id: number }; out: void }; // also Close on a message that was already sent
  // welcome
  'sample:start': { in: { sample: SampleId }; out: void };
  'judge:code': { in: { code: string }; out: boolean };
  'welcome:close': { in: void; out: void };
  // any window
  'settings:get': { in: void; out: Settings };
  'settings:set': { in: Partial<Settings>; out: Settings };
}
/** Main to window. */
export interface Events {
  'state': { state: State; notice?: Notice; label?: string }; // label: the sample or recorded-reply line
  'capture:start': { id: number; source: Source };
  'capture:stop': { id: number };
  'capture:cancel': { id: number };
  'review:open': {
    id: number; clip: Clip | null; translation: Translation; decision: Decision; target: Target;
    frames: HandFrame[]; read: HandFrame[]; readAll: boolean; mirror: boolean; sent: boolean; // read, readAll: from capture:hands
  };
  'practice:insert': { text: string }; // welcome puts it in its practice box
}
export interface Bridge {
  call<K extends keyof Calls>(name: K, data: Calls[K]['in']): Promise<Calls[K]['out']>;
  on<K extends keyof Events>(name: K, cb: (data: Events[K]) => void): () => void;
}
declare global { interface Window { signstroke: Bridge } }

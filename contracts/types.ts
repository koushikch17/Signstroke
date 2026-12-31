// Shared types. Only S5 edits this folder after S1. Others write requests in status/<session>.md.
export type State = 'idle' | 'preparing' | 'recording' | 'translating' | 'review' | 'typing' | 'notice';
export type Trigger = 'win' | 'space';
export type SampleId = 'ordinary' | 'serious' | 'cut_off';
export type Source = { kind: 'camera' } | { kind: 'sample'; sample: SampleId };
export interface Settings { trigger: Trigger; consentAt: string | null; startAtLogin: boolean }

// Clip and hands
export interface Clip {
  bytes: Uint8Array<ArrayBuffer>; mime: 'video/mp4'; durationSec: number; width: number; height: number;
  /** True only when the time or size limit ended the clip, or the sample's manifest says so. */
  cutAtEnd: boolean;
  source: Source;
}
/** x and y are 0..1 of the unmirrored frame. z is from MediaPipe: smaller is nearer. */
export type Point = [x: number, y: number, z: number];
/** side is MediaPipe's own label, never swapped: the person's own hand. */
export interface Hand { side: 'L' | 'R'; score: number; points: Point[] }
/**
 * Confidence, 0 to 255, row by row, of the whole unmirrored frame. Stretched to its own size, so not the frame's shape.
 * data: body skin, which is hands, arms and neck. face: face skin.
 */
export interface SkinMask { width: number; height: number; data: Uint8Array<ArrayBuffer>; face: Uint8Array<ArrayBuffer> }
/** t is seconds from the first recorded frame. points has 21 entries. skin is of this same frame, and only there when the frame was read from the finished clip. */
export interface HandFrame { t: number; hands: Hand[]; skin?: SkinMask }
export interface CaptureFacts {
  durationSec: number; signingSec: number; handsSeen: number; cutAtEnd: boolean;
  /** False: hand tracking did not run. The gate then ignores signingSec and handsSeen. */
  tracked: boolean;
}
/** Absolute URLs. Defaults are HAND_ASSETS in limits.ts, resolved against location.origin. */
export interface Assets { mediapipe: string; model: string; worker: string }
export interface Tracker { detect(video: HTMLVideoElement, tMs: number): HandFrame; close(): void }
export interface Stopper { push(frame: HandFrame): { low: boolean; secondsLeft: number; stop: boolean } }
export interface Capture { stop(reason: StopReason): Promise<Clip>; cancel(): void }

// Translation and gate
export interface Segment { start: number; end: number; text: string }
/** recorded: a saved real reply, not a live translation. */
export interface Translation { text: string; confidence: number | null; segments: Segment[]; model: string; recorded?: boolean }
export interface Target { id: number; hwnd: string; app: string; elevated: boolean }
export interface Mark { start: number; end: number }
/** reasons are for tests only. line and marks are for the user. Never carries a score. */
export interface Decision { action: 'type' | 'review' | 'nothing'; reasons: string[]; line: string; marks: Mark[] }

// Results and errors
export type InsertResult = 'ok' | 'moved' | 'gone' | 'stale' | 'password' | 'elevated' | 'modifier' | 'blocked' | 'error' | 'partial';
export type CaptureError = 'no_camera' | 'camera_blocked' | 'camera_in_use' | 'camera_dark' | 'no_signing' | 'bad_clip';
export type StopReason = 'key' | 'hands_low' | 'time' | 'size';
export type ServiceError = 'offline' | 'busy' | 'no_credit' | 'bad_clip' | 'unauthorised' | 'server';

// Our server
// GET    /api/health             -> { ok: true, ready }
// POST   /api/token              TokenRequest -> TokenReply. A wrong code is 401.
// POST   /api/translate          Bearer token, video/mp4 body, Idempotency-Key (one UUID per clip) -> 202 TranslateReply
// GET    /api/translate/:handle  Bearer token -> JobReply
// DELETE /api/translate/:handle  Bearer token -> 204
// Any error                      ApiError. A 413 or 429 that is not JSON means bad_clip or busy. Only the app makes 'offline'.
export interface Health { ok: true; ready: boolean }
export interface TokenRequest { code?: string }
export interface TokenReply { token: string; tier: 'user' | 'judge'; expires: string }
export interface TranslateReply { handle: string }
export type JobReply = { status: 'working' } | { status: 'done'; translation: Translation } | { status: 'failed'; code: ServiceError };
export interface ApiError { code: ServiceError; retryAfter?: number }

// Samples: samples/manifest.json is Sample[]. file and reply are paths inside samples/.
export interface Sample {
  id: SampleId; file: string; intendedEnglish: string; cutAtEnd: boolean; sha256: string; durationSec: number; made: string;
  /** A Translation JSON saved from a real call, or null. Never written by hand. */
  reply: string | null;
}

// Pages that other sessions host
export interface ReviewProps {
  clip: Clip | null; translation: Translation; decision: Decision; target: Target;
  /** frames: seen live while recording. read: read from the finished clip, with masks, from its start. readAll: nothing is missing in read. Else the review reads the rest itself. */
  frames?: HandFrame[]; read?: HandFrame[]; readAll?: boolean; mirror: boolean; sent?: boolean; assets?: Assets;
  onType(text: string): Promise<InsertResult>; onCopy(text: string): void; onAgain(): void; onDiscard(): void;
}
export interface WelcomeProps {
  samples: Sample[]; onAgree(): void; onNotNow(): void; onSample(id: SampleId): void; onJudgeCode(code: string): Promise<boolean>;
}

import type { CaptureError, SampleId, ServiceError, Trigger } from './types.ts';
import type { NoticeAction } from './ipc.ts';
// Every on-screen string. No other file may hold one. Insert with textContent only.

const NO_CONTACT = 'Signstroke has not contacted anyone.';
const keyName = (t: Trigger): string => (t === 'win' ? 'Windows' : 'Space');

export const WORDS = {
  appName: 'Signstroke',

  welcome: {
    heading: 'Welcome to Signstroke',
    consent: 'Signstroke turns ASL into English and types it where your cursor is. Your full video, including your face, goes through our server to Sign-Speak. Sign-Speak may keep it for 30 days or longer and use it to train AI. The review shows only drawn hands. Not for emergencies or for talking with police. Adults only.',
    agree: 'I agree',
    notNow: 'Not now',
    samplesHeading: 'Try a sample',
    samplesNote: 'No camera needed. A sample uses a computer-made signer, not a person.',
    samples: { ordinary: 'Ordinary message', serious: 'Serious message', cut_off: 'Message cut off' } satisfies Record<SampleId, string>,
    intended: (english: string): string => `Meant to say: “${english}”`,
    practiceLabel: 'Practice box',
    practiceHint: 'Click here, then start signing. The English appears here.',
    judgeQuestion: 'Have a judge code?',
    judgeLabel: 'Judge code',
    judgeUse: 'Use code',
    judgeOk: 'Judge code accepted.',
    judgeBad: "That code didn't work. Check it and try again.",
    noSamples: 'No samples are installed in this copy.',
  },

  pill: {
    preparing: 'Get ready',
    recording: (t: Trigger): string => `Sign now. Tap ${keyName(t)} to stop.`,
    framing: 'Move back. Keep your face and hands in view.',
    stoppingIn: (n: number): string => `Stopping in ${n}… Keep signing to continue.`,
    nearLimit: '5 seconds left',
    translating: 'Translating…',
    slow: 'Still translating. You can keep working.',
    skip: (t: Trigger): string => `Tap ${keyName(t)} to skip ahead.`,
  },

  notice: {
    cancelledRecording: 'Cancelled. Nothing was sent.',
    cancelledTranslating: 'Cancelled. Nothing was typed.',
    sentTo: (app: string): string => `Sent to ${app}`,
    sentToPractice: 'Sent to the practice box.',
    moved: 'You moved to another window. Nothing was typed.',
    password: "Signstroke doesn't type into password boxes.",
    elevated: "Windows won't let us type here.",
    notTyped: "We couldn't type here. Nothing was typed.",
    partial: 'Only part of it may have been typed. Check it there.',
    copied: 'Copied.',
    discarded: 'Removed from this PC. Sign-Speak may still have a copy.',
    shortcutStopped: 'The shortcut stopped. Use the tray menu.',
  },

  captureErrors: {
    no_camera: 'No camera found. Connect one.',
    camera_blocked: 'Windows is blocking the camera.',
    camera_in_use: 'Another app is using the camera. Close it first.',
    camera_dark: 'The camera is covered or the room is too dark.',
    no_signing: "We didn't see any signing. Nothing was typed.",
    bad_clip: "This clip couldn't be read. Please sign again.",
  } satisfies Record<CaptureError, string>,

  serviceErrors: {
    offline: 'No internet. Nothing was typed.',
    busy: "Translation isn't working right now. Nothing was typed.",
    server: "Translation isn't working right now. Nothing was typed.",
    unauthorised: "Translation isn't working right now. Nothing was typed.",
    no_credit: 'The translation limit has been reached.',
    bad_clip: "This clip couldn't be read. Please sign again.",
  } satisfies Record<ServiceError, string>,

  actions: {
    copy: 'Copy',
    check_last: 'Check last one',
    insert_here: 'Insert here',
    try_again: 'Try again',
    discard: 'Discard',
    open_camera_settings: 'Open settings',
    restart_keys: 'Restart',
    cancel: 'Cancel',
    recorded_sample: 'Try a recorded sample',
  } satisfies Record<NoticeAction, string>,

  /** Why the review opened. src/gate picks one. */
  why: {
    emergency: `If you need help now, contact emergency services another way. ${NO_CONTACT} You don't have to finish here.`,
    self_harm: `If you might hurt yourself, please contact someone now. In the US, 988 takes texts and ASL videophone calls. ${NO_CONTACT}`,
    threat_abuse: `This may be about someone's safety. Please check it says what you mean. ${NO_CONTACT}`,
    medical: 'This looks like it is about health.',
    police_legal: 'This looks like it is about police or the law.',
    consent: 'This looks like a yes or no that matters.',
    important: 'This looks important. Make sure it says what you mean.',
    important_private: 'This looks important and private. Make sure it says what you mean, and check where it will be typed.',
    confidential: 'This may include something private. Check where it will be typed.',
    money: 'This looks like it is about money. Please check the amounts and who it is for.',
    address_contact: 'This includes an address or contact details. Please check each one.',
    suspicious: 'This text looks unusual. Check it, and where it will be typed.',
    odd_text: 'This may be incomplete or have a mistake.',
    terminal: 'This app may run what is typed. Check it carefully.',
    capture: 'We may have missed part of your signing.',
    unsure: "We're not sure we read this right. Please check it.",
    /** Added after the line above when facts.cutAtEnd is true. */
    timeRanOut: 'Time ran out. Part of your message may be missing.',
  },

  review: {
    heading: 'Check this before it is typed',
    sentHeading: 'Your last message',
    alreadySent: "This was already sent and can't be changed here.",
    fullEnglish: 'Full English',
    editLabel: 'Edit the English',
    willBeTypedIn: 'Will be typed in ', // the app name follows, in bold
    faceNote: 'Face and expression are not shown. Check questions and “not”.',
    drawing: 'Drawing your hands…',
    notTrackedHere: 'Hand not tracked here',
    handsFailed: "We couldn't draw your hands clearly. Please check the English.",
    handsLabel: 'Drawing of your hands, with the English for this moment',
    left: 'L',
    right: 'R',
    type: 'Type it',
    again: 'Sign again',
    discard: 'Discard',
    edit: 'Edit',
    cancelEdit: 'Cancel edit',
    copy: 'Copy',
    close: 'Close',
    replay: 'Replay',
    play: 'Play',
    pause: 'Pause',
    previous: 'Previous',
    next: 'Next',
    halfSpeed: 'Half speed',
  },

  labels: {
    sample: 'Sample: computer-made signer, not a person.',
    recordedReply: 'Recorded earlier. Not translated live.',
    preview: 'Preview. The product is the Windows app.',
  },

  tray: {
    start: 'Start signing',
    stop: 'Stop',
    cancel: 'Cancel',
    sample: 'Try a sample',
    insertHere: 'Insert here',
    checkLast: 'Check last one',
    copyLast: 'Copy last',
    shortcut: 'Shortcut',
    shortcutWin: 'Double-press Windows',
    shortcutSpace: 'Double-press Space',
    startAtLogin: 'Start at login',
    withdraw: 'Withdraw consent',
    restart: 'Restart shortcut',
    open: 'Open Signstroke',
    quit: 'Quit',
  },
} as const;

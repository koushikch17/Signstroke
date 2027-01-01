import type { CaptureError, SampleId, ServiceError, Trigger } from './types.ts';
import type { NoticeAction } from './ipc.ts';
// Every on-screen string. No other file may hold one. Insert with textContent only.

const NO_CONTACT = 'Signstroke has not contacted anyone.';
// tools/build.mjs fills in BUILT_FOR_MAC, for the pages too: a page has no "process", so it cannot ask. Without it, as in the tests: Windows, unless SIGNSTROKE_MAC says yes.
declare const BUILT_FOR_MAC: boolean | undefined;
const MAC = typeof BUILT_FOR_MAC !== 'undefined' ? BUILT_FOR_MAC : typeof process !== 'undefined' && process.env.SIGNSTROKE_MAC === 'yes';
const MAIN_KEY = MAC ? 'fn' : 'Windows', COMPUTER = MAC ? 'Mac' : 'PC', PLACE = MAC ? 'in the menu bar' : 'near the clock', SECOND_KEYS = MAC ? 'Control+Option+S' : 'Ctrl+Alt+S';
const keyName = (t: Trigger): string => (t === 'win' ? MAIN_KEY : 'Space');

export const WORDS = {
  appName: 'Signstroke',

  welcome: {
    heading: 'Welcome to Signstroke',
    consent: `Signstroke turns ASL into English and types it where your cursor is. Your full video, including your face, goes through our server to Sign-Speak. Sign-Speak may keep it for 30 days or longer and use it to train AI. The review shows your real hands, cut from your video on this ${COMPUTER}. A little of your face may show when a hand crosses it. Not for emergencies or for talking with police. Adults only.`,
    agree: 'I agree',
    notNow: 'Not now',
    readyHeading: 'Signstroke is ready',
    ready: (t: Trigger): string => `Click where you want to type, then double-press ${keyName(t)}. You can close this window. Signstroke keeps running ${PLACE}.`,
    stillRunning: 'Signstroke is still running',
    stillRunningHow: (t: Trigger): string => `Click where you want to type, then double-press ${keyName(t)}. To quit, use its icon ${PLACE}.`,
    /** Only on a Mac, under the line "ready". */
    macSteps: (MAC ? [
      'If the shortcut does nothing, open System Settings, Privacy & Security, and allow Signstroke under Accessibility and under Input Monitoring. Then quit Signstroke and open it again. On macOS 27, Accessibility has another name: Device Control and Data Access, or System & App Protection Override.',
      'In System Settings, Keyboard, set “Press fn key to” to “Do Nothing”.',
      'Control+Option+S also works, to start and to stop.',
    ] : []) as readonly string[],
    samplesHeading: 'Try a sample',
    samplesNote: 'No camera needed. A sample uses a computer-made signer, not a person.',
    samples: { ordinary: 'Ordinary message', serious: 'Serious message', cut_off: 'Message cut off' } satisfies Record<SampleId, string>,
    intended: (english: string): string => `Meant to say: “${english}”`,
    practiceLabel: 'Practice box',
    practiceHint: (t: Trigger): string => `Click here, then double-press ${keyName(t)} and sign. The English appears here.`,
    judgeQuestion: 'Have a judge code?',
    judgeLabel: 'Judge code',
    judgeUse: 'Use code',
    judgeOk: `Judge code accepted.${MAC ? ' Type it again each time you start Signstroke.' : ''}`,
    judgeBad: "We couldn't check that code. Check the code and your internet. If both are fine, our server may be down.",
    noSamples: 'No samples are installed in this copy.',
  },

  pill: {
    preparing: 'Get ready',
    recording: (t: Trigger): string => `Sign now. Press ${keyName(t)} once when you're done.`,
    framing: 'Move back. Keep your face and hands in view.',
    stoppingIn: (n: number): string => `Stopping in ${n}… Keep signing to continue.`,
    nearLimit: (n: number): string => n === 1 ? '1 second left' : `${n} seconds left`,
    translating: 'Translating…',
    slow: 'Still translating. Stay in this window.',
    skip: (t: Trigger): string => `Tap ${keyName(t)} to skip ahead.`,
    /** No tap works now: the helper is not running, or Windows gave it no keys. */
    recordingNoKey: `Sign now. Press ${SECOND_KEYS} when you're done.`,
    skipNoKey: `Press ${SECOND_KEYS} to skip ahead.`,
  },

  notice: {
    cancelledRecording: 'Cancelled. Nothing was sent.',
    cancelledTranslating: 'Cancelled. Nothing was typed.',
    sentTo: (app: string): string => `Sent to ${app}`,
    sentToPractice: 'Sent to the practice box.',
    noEnglish: 'No English came back. Please sign again.',
    moved: 'You moved to another window. Nothing was typed.',
    password: "Signstroke doesn't type into password boxes.",
    elevated: "Windows won't let us type here.",
    notTyped: "We couldn't type here. Nothing was typed.",
    partial: MAC ? 'Some or all of it may be missing. Check it there.' : 'Only part of it may have been typed. Check it there.',
    copied: 'Copied.',
    discarded: `Removed from this ${COMPUTER}. Sign-Speak may still have a copy.`,
    shortcutStopped: `The shortcut stopped. Use ${MAC ? 'the Signstroke menu in the menu bar' : 'the tray menu'}.`,
    /** Only a Mac says this. */
    noAccess: 'Allow Signstroke in System Settings, Privacy & Security: Accessibility and Input Monitoring. Then quit and open it again.',
  },

  captureErrors: {
    no_camera: 'No camera found. Connect one.',
    camera_blocked: `${MAC ? 'macOS' : 'Windows'} is blocking the camera.`,
    camera_in_use: 'Another app is using the camera. Close it first.',
    camera_dark: 'The camera is covered or the room is too dark.',
    no_signing: "We didn't see any signing. Nothing was typed.",
    bad_clip: "This clip couldn't be read. Please sign again.",
  } satisfies Record<CaptureError, string>,

  serviceErrors: {
    offline: "We can't reach our server. Check your internet, then try again. Nothing was typed.",
    busy: "Translation isn't working right now. Nothing was typed.",
    server: "Translation isn't working right now. Nothing was typed.",
    unauthorised: "Translation isn't working right now. Nothing was typed.",
    no_credit: 'No translation credit is left. Nothing was typed. Judges: enter your code in Open Signstroke.',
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
    faceNote: 'This shows your hands, not your expression. A little of your face or clothes may show. Check questions and “not”.',
    drawing: 'Getting your hands from the video…',
    notTrackedHere: 'Hand not tracked here',
    handsFailed: "We couldn't show your hands clearly. Please check the English.",
    handsLabel: 'Your hands from the video, with the English for this moment',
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
    shortcutWin: `Double-press ${MAIN_KEY}`,
    shortcutSpace: 'Double-press Space',
    startAtLogin: 'Start at login',
    withdraw: 'Withdraw consent',
    restart: 'Restart shortcut',
    open: 'Open Signstroke',
    quit: 'Quit',
  },
} as const;

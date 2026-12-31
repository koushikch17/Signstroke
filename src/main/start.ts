/** Windows starts the app with this word at login. Every other start is by a person: the installer, the Start menu, the desktop. */
export const AT_LOGIN = '--at-login';

/** A person who starts the app must see a window: an icon near the clock alone looks as if nothing had opened. At login it stays quiet, unless there is no consent yet. */
export const opensWindow = (argv: readonly string[], hasConsent: boolean): boolean => !hasConsent || !argv.includes(AT_LOGIN);
/** What Windows is told to start at login. */
export const loginItem = (on: boolean): { openAtLogin: boolean; args: string[] } => ({ openAtLogin: on, args: [AT_LOGIN] });

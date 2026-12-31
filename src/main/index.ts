import { app } from 'electron';
import { nameOf, realParts, runApp } from './app.ts';

// Flags, read by app.ts: --smoke opens every page once and quits. Only when not packaged: --api=<url> and --keys-test.
if (!app.requestSingleInstanceLock()) app.quit();
else runApp({ argv: process.argv, parts: realParts }).catch((e: unknown) => { console.error(`Signstroke did not start: ${nameOf(e)}`); app.exit(1); });

// The two small files in the user's folder: settings, and the server token (encrypted). No Electron: app.ts passes safeStorage.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { LIMITS } from '../../contracts/limits.ts';
import type { Settings } from '../../contracts/types.ts';
import { isObj } from './guards.ts';
import type { TokenStore } from './service.ts';

/** Anything odd gives the default for that part. Consent must be a real date. */
export function parseSettings(text: string): Settings {
  let v: unknown;
  try { v = JSON.parse(text); } catch { v = null; }
  const o = isObj(v) ? v : {};
  return {
    trigger: o.trigger === 'win' || o.trigger === 'space' ? o.trigger : LIMITS.defaultTrigger,
    consentAt: typeof o.consentAt === 'string' && Number.isFinite(Date.parse(o.consentAt)) ? o.consentAt : null,
    startAtLogin: o.startAtLogin === true,
  };
}
/** All or nothing: a crash while writing leaves the old file. */
function write(file: string, content: string): void {
  const temp = `${file}.tmp`; writeFileSync(temp, content);
  try { renameSync(temp, file); } catch { writeFileSync(file, content); rmSync(temp, { force: true }); } // antivirus can hold the old file for a moment
}
export function createSettingsFile(file: string): { load(): Settings; save(s: Settings): void } {
  return {
    load: () => { try { return parseSettings(readFileSync(file, 'utf8')); } catch { return parseSettings(''); } },
    save(s) { try { write(file, `${JSON.stringify(s)}\n`); } catch (e) { rmSync(file, { force: true }); throw e; } }, // no file means no consent: a withdrawal must not come back
  };
}

/** The part of Electron's safeStorage that is used. */
export interface Safe { isAsyncEncryptionAvailable(): Promise<boolean>; encryptStringAsync(s: string): Promise<Buffer>; decryptStringAsync(b: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }> }
/** Without encryption the token stays in memory. It is never written plain. */
export function createTokenStore(file: string, safe: Safe): TokenStore {
  let memory: string | null = null;
  const can = async (): Promise<boolean> => { try { return await safe.isAsyncEncryptionAvailable(); } catch { return false; } };
  async function set(value: string): Promise<void> {
    memory = value;
    if (await can()) write(file, (await safe.encryptStringAsync(value)).toString('base64')); else rmSync(file, { force: true });
  }
  return {
    set,
    async get() {
      if (memory !== null) return memory;
      let stored: string; try { stored = readFileSync(file, 'utf8'); } catch { return null; }
      if (!await can()) return null;
      try {
        const r = await safe.decryptStringAsync(Buffer.from(stored, 'base64'));
        memory = r.result; if (r.shouldReEncrypt) await set(r.result).catch(() => { /* the old file still works */ });
        return memory;
      } catch { return null; }
    },
    async clear() { memory = null; rmSync(file, { force: true }); },
  };
}

// Compiles the keyboard helper: C# with the compiler inside Windows, Swift on a Mac. Usage: node tools/build-helper.mjs [source.cs] [output.exe]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const windows = process.platform === 'win32', mac = process.platform === 'darwin';
const src = resolve(process.argv[2] ?? (mac ? 'native/keys.swift' : 'native/keys.cs')), out = resolve(process.argv[3] ?? (mac ? 'native/bin/keys' : 'native/bin/keys.exe'));
const csc = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (windows && !existsSync(csc)) { console.error(`compiler not found: ${csc}`); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
const refs = ['System.Windows.Forms.dll', 'System.Drawing.dll'];
// Off Windows, mono's mcs only proves that the code is C# 5 and compiles. MONO_LIB: a folder holding System.Windows.Forms.dll.
const [tool, args] = mac
  ? ['swiftc', ['-swift-version', '5', '-O', '-target', `${process.arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos13.0`, src, '-o', out]]
  : windows
  ? [csc, ['/nologo', '/platform:x64', '/target:winexe', '/codepage:65001', ...refs.map(r => `/r:${r}`), `/out:${out}`, src]]
  : ['mcs', ['-langversion:5', ...(process.env.MONO_LIB ? [`-lib:${process.env.MONO_LIB}`] : []), '-platform:x64', '-target:winexe', ...refs.map(r => `-r:${r}`), `-out:${out}`, src]];
const r = spawnSync(tool, args, { stdio: 'inherit' });
if (mac && r.error) { console.error('The Swift compiler is missing. Run: xcode-select --install'); process.exit(1); }
if (r.error || r.status !== 0) { console.error(`helper build failed: ${r.error?.message ?? `exit ${r.status}`}. If it says the file is in use, quit Signstroke first.`); process.exit(1); }
console.log(`helper ok: ${out}`);

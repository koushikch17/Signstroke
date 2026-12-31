// Starts Electron on the built app. Flags pass through: npm start -- --smoke
// VS Code can hand its own ELECTRON_RUN_AS_NODE to terminals and Claude Code. With it set, Electron runs as plain Node and no window opens.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

delete process.env.ELECTRON_RUN_AS_NODE;
const child = spawn(createRequire(import.meta.url)('electron'), ['.', ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('error', e => { console.error(`Electron did not start: ${e.message}. Run: npx install-electron`); process.exit(1); });
child.on('exit', code => process.exit(code ?? 1));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill());

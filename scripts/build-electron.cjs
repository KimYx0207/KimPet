const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

// This directory contains compiler-owned output only. Remove previous layouts
// before compiling so a local package cannot retain obsolete Electron entries.
fs.rmSync('dist-electron', { recursive: true, force: true });
const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.electron.json'], { stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);

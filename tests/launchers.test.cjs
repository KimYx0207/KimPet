const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const isWindows = process.platform === 'win32';
const repo = path.resolve(__dirname, '..');

function launcherFixture(t, { dependencies = true, binary = true, npmStatus = 0, installStatus = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kimpet launcher '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'project with spaces');
  const bins = path.join(root, 'bin');
  const log = path.join(root, 'calls.log');
  fs.mkdirSync(app);
  fs.mkdirSync(bins);

  const script = isWindows ? 'launch.bat' : 'launch.command';
  fs.copyFileSync(path.join(repo, isWindows ? '启动毛球.bat' : 'start-mac.command'), path.join(app, script));
  // Existing build outputs must never bypass npm start's build step.
  fs.mkdirSync(path.join(app, 'dist-electron', 'electron'), { recursive: true });
  fs.writeFileSync(path.join(app, 'dist-electron', 'main.js'), '// stale legacy output');
  fs.writeFileSync(path.join(app, 'dist-electron', 'electron', 'main.js'), '// stale current output');

  if (dependencies) {
    const electron = path.join(app, 'node_modules', 'electron');
    fs.mkdirSync(electron, { recursive: true });
    fs.writeFileSync(path.join(electron, 'package.json'), JSON.stringify({ version: '43.9.2' }));
    // Electron 42+ exposes install-electron as a CLI. The launchers must not
    // assume the old postinstall script or a platform-specific binary path.
    if (binary) {
      const executable = isWindows
        ? path.join(electron, 'dist', 'electron.exe')
        : path.join(electron, 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');
      fs.mkdirSync(path.dirname(executable), { recursive: true });
      fs.writeFileSync(executable, '');
    }
  }

  if (isWindows) {
    fs.writeFileSync(path.join(bins, 'npm.cmd'), [
      '@echo off',
      '>>"%KIMPET_LAUNCH_LOG%" echo npm %*',
      'if "%*"=="exec --no -- install-electron" exit /b %KIMPET_INSTALL_STATUS%',
      'exit /b %KIMPET_NPM_STATUS%',
    ].join('\r\n'));
  } else {
    const npm = path.join(bins, 'npm');
    fs.writeFileSync(npm, [
      '#!/bin/sh',
      'printf "npm %s\\n" "$*" >> "$KIMPET_LAUNCH_LOG"',
      'if [ "$*" = "exec --no -- install-electron" ]; then exit "$KIMPET_INSTALL_STATUS"; fi',
      'exit "$KIMPET_NPM_STATUS"',
      '',
    ].join('\n'));
    fs.chmodSync(npm, 0o755);
  }

  const env = { ...process.env };
  // Windows environment names are case-insensitive; avoid duplicate PATH/Path keys.
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = `${bins}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}${env[pathKey] || ''}`;
  Object.assign(env, {
    CI: 'true',
    KIMPET_LAUNCH_LOG: log,
    KIMPET_NPM_STATUS: String(npmStatus),
    KIMPET_INSTALL_STATUS: String(installStatus),
  });

  return {
    run() {
      const result = isWindows
        ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', script], { cwd: app, env, encoding: 'utf8', timeout: 10000 })
        : spawnSync('/bin/bash', [path.join(app, script)], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
      assert.ifError(result.error);
      return { ...result, calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/) : [] };
    },
  };
}

test('source launcher always runs npm start even with existing output and a spaced project path', (t) => {
  const result = launcherFixture(t).run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, ['npm exec --no -- install-electron', 'npm start']);
});

test('source launcher reports and propagates a failed build or start instead of hiding it', (t) => {
  const result = launcherFixture(t, { npmStatus: 23 }).run();
  assert.equal(result.status, 23);
  assert.deepEqual(result.calls, ['npm exec --no -- install-electron', 'npm start']);
  assert.match(result.stdout + result.stderr, /failed/i);
});

test('source launcher explains missing dependencies and never attempts startup', (t) => {
  const result = launcherFixture(t, { dependencies: false }).run();
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.calls, []);
  assert.match(result.stdout + result.stderr, /npm ci/);
});

test('failed Electron binary installation stops startup and retains its exit code', (t) => {
  const result = launcherFixture(t, { binary: false, installStatus: 31 }).run();
  assert.equal(result.status, 31);
  assert.deepEqual(result.calls, ['npm exec --no -- install-electron']);
  assert.match(result.stdout + result.stderr, /failed/i);
});

test('successful Electron binary installation precedes the build and start command', (t) => {
  const result = launcherFixture(t, { binary: false }).run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, ['npm exec --no -- install-electron', 'npm start']);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMainHarness } = require('./helpers/main.cjs');

test('main rejects child/foreign IPC and allows local app main-frame calls', t => {
  const f = createMainHarness(t);
  assert.equal(f.invoke('config:load').personaName, f.state.config.personaName);
  assert.throws(() => f.invokeAs('config:load', { ...f.event(), senderFrame: { url: f.event().senderFrame.url } }), /拒绝/);
  f.mainWindow.webContents.mainFrame.url = 'https://attacker.example/';
  assert.throws(() => f.invoke('config:load'), /拒绝/);
  f.ipc.emit('moss:connect', f.event(), { apiKey: 'must-not-send' });
  assert.equal(f.state.calls.some(call => call[0] === 'connect'), false);
});

test('native window does not create popup windows or navigate away from the app entry', t => {
  const f = createMainHarness(t);
  assert.deepEqual(f.mainWindow.openHandler({ url: 'https://example.test' }), { action: 'deny' });
  let prevented = false;
  f.mainWindow.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }, 'https://example.test');
  assert.equal(prevented, true);
});

test('screen capture grants only the owned main frame and never substitutes a closed selected window', async t => {
  const f = createMainHarness(t), frame = f.mainWindow.webContents.mainFrame;
  f.state.sources = [{ id: 'screen:1' }, { id: 'window:2' }];
  const capture = requested => new Promise(resolve => f.state.permissions.display({ frame: requested }, resolve));
  assert.deepEqual(await capture({ url: frame.url }), {});
  assert.equal((await capture(frame)).video.id, 'screen:1');
  f.invoke('media:set-screen-source', 'window:2');
  assert.equal((await capture(frame)).video.id, 'window:2');
  f.state.sources = [{ id: 'screen:1' }];
  assert.deepEqual(await capture(frame), {});
  assert.equal(f.state.permissions.check(f.mainWindow.webContents, 'media', '', { isMainFrame: true, requestingUrl: frame.url }), true);
  assert.equal(f.state.permissions.check(f.mainWindow.webContents, 'media', '', { isMainFrame: false, requestingUrl: frame.url }), false);
});

test('avatar import commits config before replacing the previous file; disk failure rolls back only the candidate', async t => {
  const f = createMainHarness(t);
  const old = path.join(f.userData, 'custom-avatar.png'); fs.writeFileSync(old, 'valid-image-old');
  f.state.config.customAvatarFile = 'custom-avatar.png'; f.state.dialogPath = old;
  f.state.failSave = true;
  assert.deepEqual(await f.invoke('avatar:pick'), { ok: false, error: 'disk full' });
  assert.deepEqual(fs.readdirSync(f.userData), ['custom-avatar.png']);
  assert.equal(fs.readFileSync(old, 'utf8'), 'valid-image-old');
  f.state.failSave = false;
  const result = await f.invoke('avatar:pick');
  assert.equal(result.ok, true);
  assert.equal(f.state.config.customAvatarFile, result.fileName);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.readFileSync(path.join(f.userData, result.fileName), 'utf8'), 'valid-image-old');
});

test('failed avatar clear retains both original file and saved selection', t => {
  const f = createMainHarness(t);
  const old = path.join(f.userData, 'custom-avatar.gif'); fs.writeFileSync(old, 'valid-image-animation');
  f.state.config.customAvatarFile = 'custom-avatar.gif'; f.state.config.characterMode = 'custom';
  f.state.failSave = true;
  assert.throws(() => f.invoke('avatar:clear'), /disk full/);
  assert.equal(fs.existsSync(old), true);
  assert.equal(f.state.config.customAvatarFile, 'custom-avatar.gif');
});

test('native always-on-top changes only after a successful single configuration save', t => {
  const f = createMainHarness(t);
  f.state.failSave = true;
  assert.throws(() => f.invoke('config:save', { alwaysOnTop: false }), /disk full/);
  assert.equal(f.mainWindow.alwaysOnTop, true);
  f.state.failSave = false;
  f.invoke('config:save', { alwaysOnTop: false });
  assert.equal(f.mainWindow.alwaysOnTop, false);
  assert.equal(f.state.calls.filter(call => call[0] === 'save').length, 1);
});

test('rapid pet moves do not synchronously rewrite config; drag end persists only the final position', t => {
  const f = createMainHarness(t);
  let position = [0, 0];
  f.mainWindow.getPosition = () => position;
  for (let i = 1; i <= 100; i += 1) {
    position = [i, i + 10];
    f.mainWindow.emit('moved');
  }
  assert.equal(f.state.calls.filter(call => call[0] === 'save').length, 0);
  f.ipc.emit('window:drag-end', f.event());
  assert.deepEqual(f.state.calls.filter(call => call[0] === 'save'), [['save', { windowX: 100, windowY: 110 }]]);
  f.mainWindow.emit('moved');
  f.ipc.emit('window:drag-end', f.event());
  assert.equal(f.state.calls.filter(call => call[0] === 'save').length, 1, 'unchanged positions are not written again');
});

test('a failed position write leaves the app usable and a later drag can retry', t => {
  const f = createMainHarness(t);
  f.mainWindow.getPosition = () => [200, 300];
  f.state.failSave = true;
  assert.doesNotThrow(() => f.mainWindow.emit('moved'));
  assert.doesNotThrow(() => f.ipc.emit('window:drag-end', f.event()));
  f.state.failSave = false;
  f.mainWindow.emit('moved');
  f.ipc.emit('window:drag-end', f.event());
  assert.equal(f.state.config.windowX, 200);
  assert.equal(f.state.config.windowY, 300);
});

test('the pet context menu and tray both offer update checks and a real exit action', t => {
  const f = createMainHarness(t);
  f.ipc.emit('pet:context-menu', f.event());
  const popup = f.state.calls.find(call => call[0] === 'popup');
  assert.ok(popup, 'right-click opens a native menu belonging to the pet window');
  assert.equal(popup[2].window, f.mainWindow);
  for (const menu of [popup[1], f.state.trayMenu]) {
    assert.ok(menu.some(item => item.label === '检查更新'));
    assert.ok(menu.some(item => item.label === '退出老金桌宠'));
  }
  popup[1].find(item => item.label === '退出老金桌宠').click();
  assert.ok(f.state.calls.some(call => call[0] === 'gracefulClose'));
  assert.ok(f.state.calls.some(call => call[0] === 'quit'));
  let prevented = false;
  f.mainWindow.emit('close', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false, 'Exit must not be intercepted as hide-to-tray');
});

test('native visibility reports hidden/restored windows without disconnecting an active call', async t => {
  const f = createMainHarness(t);
  assert.equal(await f.invoke('window:get-visibility'), true);
  f.mainWindow.hide();
  assert.equal(await f.invoke('window:get-visibility'), false);
  f.mainWindow.showInactive();
  const visibility = f.state.calls.filter(call => call[0] === 'send' && call[2] === 'window:visibility-changed');
  assert.deepEqual(visibility.map(call => call[3]), [false, true]);
  assert.equal(f.state.calls.some(call => call[0] === 'gracefulClose'), false);
});

test('development update IPC is honest and does not launch an installer', async t => {
  const f = createMainHarness(t);
  for (const channel of ['update:get-status', 'update:check', 'update:download', 'update:install']) {
    const status = await f.invoke(channel);
    assert.equal(status.mode, 'development');
    assert.equal(status.phase, 'unsupported');
    assert.equal(status.canInstall, false);
  }
  assert.equal(f.state.calls.some(call => call[0] === 'quit'), false);
});

test('hidden settings receive no microphone meter rendering traffic; reopening resumes it', t => {
  const f = createMainHarness(t);
  f.ipc.emit('settings:toggle', f.event());
  const settings = f.state.windows[1];
  assert.ok(settings.isVisible());
  f.ipc.emit('pet:report-mic-level', f.event(), 0.4);
  settings.hide();
  for (let i = 0; i < 30; i += 1) f.ipc.emit('pet:report-mic-level', f.event(), 0.5);
  settings.show();
  f.ipc.emit('pet:report-mic-level', f.event(), 0.6);
  const levels = f.state.calls.filter(call => call[0] === 'send' && call[2] === 'pet:mic-level-changed');
  assert.deepEqual(levels.map(call => call[3]), [0.4, 0.6]);
});

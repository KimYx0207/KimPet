const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const {
  UpdateService,
  createElectronUpdaterAdapter,
  resolveUpdateMode,
  isNewerStableVersion,
  selectGitHubRelease,
  fetchLatestGitHubRelease,
} = require('../electron/updateService.ts');

const RELEASES = 'https://github.com/KimYx0207/KimPet/releases';
const nextRelease = { version: '1.0.3', releaseUrl: `${RELEASES}/tag/v1.0.3` };
const tick = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(t, overrides = {}) {
  const events = [];
  const calls = [];
  let errorHandler;
  const adapter = {
    async check() { calls.push('check'); return nextRelease; },
    async download(progress) { calls.push('download'); progress(35); progress(100); },
    install() { calls.push('install'); },
    onError(handler) { errorHandler = handler; return () => { errorHandler = undefined; }; },
    dispose() { calls.push('dispose'); },
    ...overrides.adapter,
  };
  const service = new UpdateService({
    currentVersion: '1.0.2', platform: 'win32', arch: 'x64', isPackaged: true,
    openExternal: async url => { calls.push(`open:${url}`); },
    beforeInstall: async () => { calls.push('before-install'); },
    onStatus: status => { events.push(status); },
    ...overrides,
    adapter,
  });
  t.after(() => service.dispose());
  return { service, calls, events, emitError: error => errorHandler?.(error) };
}

function githubRelease(version = '1.0.3') {
  const tag = `v${version}`;
  const names = [`KimPet-${version}-Win-Portable.exe`, `KimPet-${version}-Mac-arm64.dmg`, `KimPet-${version}-Mac-x64.dmg`];
  return {
    tag_name: tag, draft: false, prerelease: false,
    assets: names.map(name => ({ name, browser_download_url: `${RELEASES}/download/${tag}/${name}` })),
  };
}

test('update mode distinguishes NSIS, portable, both Mac architectures, development and unsupported targets', () => {
  const env = { platform: 'win32', arch: 'x64', isPackaged: true };
  assert.equal(resolveUpdateMode(env), 'windows-installer');
  assert.equal(resolveUpdateMode({ ...env, isPortable: true }), 'windows-portable');
  assert.equal(resolveUpdateMode({ ...env, isPackaged: false }), 'development');
  assert.equal(resolveUpdateMode({ ...env, arch: 'arm64' }), 'unsupported');
  for (const arch of ['x64', 'arm64']) assert.equal(resolveUpdateMode({ ...env, platform: 'darwin', arch }), 'macos');
  assert.equal(resolveUpdateMode({ ...env, platform: 'linux' }), 'unsupported');
});

test('stable version comparison handles numeric components and never accepts downgrades or prereleases', () => {
  assert.equal(isNewerStableVersion('1.0.10', '1.0.9'), true);
  assert.equal(isNewerStableVersion('v2.0.0', '1.99.99'), true);
  for (const candidate of ['1.0.2', '1.0.1', '0.99.99', '1.1.0-beta.1', 'latest', '01.0.3', '1.0.3/evil']) {
    assert.equal(isNewerStableVersion(candidate, '1.0.2'), false);
  }
});

test('manual release selection picks the exact platform asset and constructs its own trusted release URL', () => {
  const data = githubRelease();
  data.html_url = 'https://attacker.example/release';
  for (const [mode, arch, name] of [
    ['windows-portable', 'x64', 'KimPet-1.0.3-Win-Portable.exe'],
    ['macos', 'arm64', 'KimPet-1.0.3-Mac-arm64.dmg'],
    ['macos', 'x64', 'KimPet-1.0.3-Mac-x64.dmg'],
  ]) {
    const result = selectGitHubRelease(data, mode, arch);
    assert.equal(result.releaseUrl, nextRelease.releaseUrl);
    assert.equal(result.downloadUrl, `${RELEASES}/download/v1.0.3/${name}`);
  }
});

test('manual release selection rejects external asset URLs, malformed versions and duplicate assets', () => {
  const external = githubRelease();
  external.assets[0].browser_download_url = 'https://attacker.example/update.exe';
  assert.throws(() => selectGitHubRelease(external, 'windows-portable', 'x64'));
  assert.throws(() => selectGitHubRelease({ ...githubRelease(), tag_name: '../../evil' }, 'macos', 'x64'));
  const duplicate = githubRelease();
  duplicate.assets.push(duplicate.assets[0]);
  assert.throws(() => selectGitHubRelease(duplicate, 'windows-portable', 'x64'));
  for (const flag of ['draft', 'prerelease']) assert.equal(selectGitHubRelease({ ...githubRelease(), [flag]: true }, 'macos', 'x64'), null);
  assert.equal(selectGitHubRelease({ ...githubRelease(), assets: [] }, 'macos', 'x64').downloadUrl, undefined);
});

test('public release fetch uses only the fixed repository endpoint and reports HTTP failures', async () => {
  const controller = new AbortController();
  let request;
  const fetcher = async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, text: async () => JSON.stringify(githubRelease()) };
  };
  const result = await fetchLatestGitHubRelease(controller.signal, fetcher);
  assert.equal(result.tag_name, 'v1.0.3');
  assert.equal(request.url, 'https://api.github.com/repos/KimYx0207/KimPet/releases/latest');
  assert.equal(request.options.signal, controller.signal);
  assert.equal(request.options.headers.Authorization, undefined);
  await assert.rejects(() => fetchLatestGitHubRelease(controller.signal, async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(() => fetchLatestGitHubRelease(controller.signal, async () => ({ ok: true, status: 200, text: async () => 'x'.repeat(1024 * 1024 + 1) })), /过大/);
});

test('checking an installed Windows build reports an update without downloading or installing it', async (t) => {
  const { service, calls, events } = fixture(t);
  const status = await service.checkForUpdates();
  assert.equal(status.phase, 'available');
  assert.equal(status.latestVersion, '1.0.3');
  assert.equal(status.canInstall, true);
  assert.equal(status.background, false);
  assert.deepEqual(calls, ['check']);
  assert.deepEqual(events.map(event => event.phase), ['checking', 'available']);
});

test('concurrent checks share work and a manual check promotes a background result to foreground', async (t) => {
  const pending = deferred();
  let checks = 0;
  const { service } = fixture(t, { adapter: { check: () => { checks += 1; return pending.promise; } } });
  const background = service.checkForUpdates(true);
  await tick();
  const manual = service.checkForUpdates();
  pending.resolve(nextRelease);
  assert.equal((await background).background, false);
  assert.equal((await manual).background, false);
  assert.equal(checks, 1);
});

test('a current or older native release is up to date and cannot be installed', async (t) => {
  const { service, calls } = fixture(t, { adapter: { check: async () => ({ ...nextRelease, version: '1.0.1' }) } });
  const status = await service.installUpdate();
  assert.equal(status.phase, 'up-to-date');
  assert.equal(status.latestVersion, undefined);
  assert.deepEqual(calls, []);
});

test('one explicit update action waits for download before ending a call and installing, and repeated clicks coalesce', async (t) => {
  const pending = deferred();
  let progress;
  const { service, calls, events } = fixture(t, { adapter: {
    download: callback => { calls.push('download'); progress = callback; return pending.promise; },
  } });
  await service.checkForUpdates();
  const first = service.installUpdate();
  const second = service.installUpdate();
  await tick();
  progress(38.2);
  assert.deepEqual(calls, ['check', 'download']);
  assert.equal(service.getStatus().progress, 38.2);
  pending.resolve();
  assert.equal((await first).phase, 'installing');
  assert.equal((await second).phase, 'installing');
  assert.deepEqual(calls, ['check', 'download', 'before-install', 'install']);
  assert.ok(events.some(status => status.phase === 'downloaded'));
  assert.equal((await service.installUpdate()).phase, 'installing');
  assert.equal(calls.filter(call => call === 'install').length, 1);
});

test('download-only keeps the app running, while a later install reuses the verified download', async (t) => {
  const { service, calls } = fixture(t);
  assert.equal((await service.downloadUpdate()).phase, 'downloaded');
  assert.deepEqual(calls, ['check', 'download']);
  assert.equal((await service.checkForUpdates()).phase, 'downloaded');
  assert.equal((await service.installUpdate()).phase, 'installing');
  assert.deepEqual(calls, ['check', 'download', 'before-install', 'install']);
});

test('a second click after the download has begun still joins the original install action', async (t) => {
  const pending = deferred();
  const { service, calls } = fixture(t, { adapter: { download: () => { calls.push('download'); return pending.promise; } } });
  const first = service.installUpdate();
  await tick();
  const second = service.installUpdate();
  pending.resolve();
  await Promise.all([first, second]);
  assert.equal(calls.filter(call => call === 'download').length, 1);
  assert.equal(calls.filter(call => call === 'before-install').length, 1);
  assert.equal(calls.filter(call => call === 'install').length, 1);
});

test('a download waits for an in-flight recheck before choosing the version to install', async (t) => {
  const recheck = deferred();
  let checks = 0;
  let downloads = 0;
  const { service } = fixture(t, { adapter: {
    check: async () => ++checks === 1 ? nextRelease : recheck.promise,
    download: async () => { downloads += 1; },
  } });
  await service.checkForUpdates();
  const checking = service.checkForUpdates(true);
  await tick();
  const downloading = service.downloadUpdate();
  await tick();
  assert.equal(downloads, 0);
  recheck.resolve({ version: '1.0.4', releaseUrl: `${RELEASES}/tag/v1.0.4` });
  await checking;
  assert.equal((await downloading).latestVersion, '1.0.4');
  assert.equal(downloads, 1);
});

test('a backend download or checksum failure cannot invoke install and can be retried', async (t) => {
  let downloads = 0;
  const { service, calls } = fixture(t, { adapter: { download: async () => {
    downloads += 1;
    if (downloads === 1) throw new Error('sha512 mismatch');
  } } });
  const failed = await service.installUpdate();
  assert.equal(failed.phase, 'error');
  assert.match(failed.message, /sha512 mismatch/);
  assert.ok(!calls.includes('before-install'));
  assert.ok(!calls.includes('install'));
  assert.equal((await service.installUpdate()).phase, 'installing');
  assert.equal(downloads, 2);
  assert.equal(calls.filter(call => call === 'install').length, 1);
});

test('errors while preparing to quit or starting the installer remain visible and never claim success', async (t) => {
  const { service, calls, emitError } = fixture(t, { beforeInstall: async () => { throw new Error('cannot close call'); } });
  assert.equal((await service.installUpdate()).phase, 'error');
  assert.ok(!calls.includes('install'));
  const other = fixture(t);
  await other.service.installUpdate();
  other.emitError(new Error('installer denied'));
  assert.equal(other.service.getStatus().phase, 'error');
  assert.match(other.service.getStatus().message, /installer denied/);
  emitError(new Error('unrelated late check error'));
  assert.match(service.getStatus().message, /cannot close call/);
});

test('portable and unsigned Mac updates open the selected official asset without a native install', async (t) => {
  for (const settings of [{ isPortable: true }, { platform: 'darwin', arch: 'arm64' }]) {
    const { service, calls } = fixture(t, { ...settings, fetchRelease: async () => githubRelease() });
    const available = await service.checkForUpdates();
    assert.equal(available.canInstall, false);
    const opened = await service.installUpdate();
    assert.equal(opened.phase, 'available');
    assert.match(opened.message, /手动安装/);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^open:https:\/\/github\.com\/KimYx0207\/KimPet\/releases\/download\/v1\.0\.3\//);
    assert.ok(!calls.includes('install'));
  }
});

test('missing platform assets fall back to the release page, and a browser failure is not reported as a download', async (t) => {
  const { service, calls } = fixture(t, { isPortable: true, fetchRelease: async () => ({ ...githubRelease(), assets: [] }) });
  assert.equal((await service.installUpdate()).phase, 'available');
  assert.deepEqual(calls, [`open:${nextRelease.releaseUrl}`]);
  const other = fixture(t, { isPortable: true, fetchRelease: async () => githubRelease(), openExternal: async () => { throw new Error('browser failed'); } });
  const failed = await other.service.installUpdate();
  assert.equal(failed.phase, 'error');
  assert.match(failed.message, /browser failed/);
});

test('development and unsupported platforms never use the network or native updater', async (t) => {
  for (const settings of [{ isPackaged: false }, { platform: 'linux' }]) {
    const { service, calls } = fixture(t, settings);
    assert.equal((await service.checkForUpdates()).phase, 'unsupported');
    assert.equal((await service.installUpdate()).phase, 'unsupported');
    service.start();
    assert.deepEqual(calls, []);
  }
});

test('automatic checks start after a delay, repeat after six hours, and release their timer on disposal', async (t) => {
  const timers = new Map();
  let nextId = 0;
  const scheduler = {
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const { service, calls } = fixture(t, { scheduler });
  service.start();
  service.start();
  assert.equal(timers.size, 1);
  const [id, timer] = [...timers][0];
  assert.equal(timer.delay, 10000);
  assert.deepEqual(calls, []);
  timers.delete(id);
  timer.callback();
  await tick();
  assert.deepEqual(calls, ['check']);
  assert.equal(service.getStatus().background, true);
  assert.equal([...timers.values()][0].delay, 6 * 60 * 60 * 1000);
  service.dispose();
  assert.equal(timers.size, 0);
});

test('background network failures stay marked background, while manual retry reports its own result', async (t) => {
  let attempts = 0;
  const { service } = fixture(t, { adapter: { check: async () => {
    if (++attempts === 1) throw new Error('offline');
    return nextRelease;
  } } });
  assert.equal((await service.checkForUpdates(true)).background, true);
  assert.equal(service.getStatus().phase, 'error');
  assert.equal((await service.checkForUpdates()).phase, 'available');
  assert.equal(service.getStatus().background, false);
});

test('dispose during a download stops late state changes and never invokes the installer', async (t) => {
  const pending = deferred();
  let progress;
  const { service, calls, events } = fixture(t, { adapter: { download: callback => { progress = callback; return pending.promise; } } });
  const installing = service.installUpdate();
  await tick();
  service.dispose();
  const count = events.length;
  progress(100);
  pending.resolve();
  await installing;
  assert.equal(events.length, count);
  assert.ok(!calls.includes('before-install'));
  assert.ok(!calls.includes('install'));
  assert.equal(calls.filter(call => call === 'dispose').length, 1);
});

test('status snapshots and throwing observers cannot corrupt the update state machine', async (t) => {
  const { service } = fixture(t, { onStatus: () => { throw new Error('window closed'); } });
  const status = await service.checkForUpdates();
  status.phase = 'installing';
  assert.equal(service.getStatus().phase, 'available');
  assert.equal((await service.downloadUpdate()).phase, 'downloaded');
});

test('the native adapter disables implicit installs, preserves library verification, forwards progress and cleans listeners', async () => {
  class FakeUpdater extends EventEmitter {
    autoDownload = true;
    autoInstallOnAppQuit = true;
    allowPrerelease = true;
    allowDowngrade = true;
    disableWebInstaller = false;
    calls = [];
    token = { cancel: () => { this.calls.push('cancel'); } };
    async checkForUpdates() { return { isUpdateAvailable: true, updateInfo: { version: '1.0.3' }, cancellationToken: this.token }; }
    async downloadUpdate(token) { this.calls.push(token); this.emit('download-progress', { percent: 65 }); return ['/cache/verified-setup.exe']; }
    quitAndInstall(...args) { this.calls.push(args); }
  }
  const updater = new FakeUpdater();
  const adapter = createElectronUpdaterAdapter(updater);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.disableWebInstaller, true);
  assert.equal(updater.verifyUpdateCodeSignature, undefined);
  assert.equal((await adapter.check()).version, '1.0.3');
  const progress = [];
  await adapter.download(value => progress.push(value));
  assert.deepEqual(progress, [65]);
  assert.equal(updater.calls[0], updater.token);
  assert.equal(updater.listenerCount('download-progress'), 0);
  adapter.install();
  assert.deepEqual(updater.calls[1], [true, true]);
  adapter.dispose();
  assert.equal(updater.listenerCount('error'), 0);
  assert.ok(updater.calls.includes('cancel'));
});

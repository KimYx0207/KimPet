const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createUiHarness, nodes, text, settle, deferred } = require('./helpers/ui.cjs');

const idle = { phase: 'idle', currentVersion: '1.0.2', mode: 'windows-installer', canInstall: true, message: '' };
const available = { ...idle, phase: 'available', latestVersion: '1.0.3', message: '发现可用更新' };

async function setup(t, options = {}) {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let listener;
  const calls = [];
  const api = {
    getUpdateStatus: options.getStatus || (async () => idle),
    onUpdateStatusChanged: (fn) => { listener = fn; return () => { listener = null; }; },
  };
  for (const action of ['check', 'download', 'install']) {
    const method = { check: 'checkForUpdates', download: 'downloadUpdate', install: 'installUpdate' }[action];
    api[method] = async () => { calls.push(action); return options[action] ? options[action]() : available; };
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { mosspuff: api } });
  const harness = createUiHarness(t);
  t.after(() => { if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else delete globalThis.window; });
  const { useAppUpdates, shouldShowUpdateNotice } = harness.load('src/application/useAppUpdates.ts');
  const { UpdateNotice } = harness.load('src/components/UpdateNotice.tsx');
  const render = () => {
    let state;
    harness.render(() => { state = useAppUpdates(); return null; });
    return state;
  };
  render(); await settle();
  return { render, calls, api, emit: (status) => listener(status), shouldShowUpdateNotice, notice: (props) => nodes(harness.render(() => UpdateNotice(props))) };
}

test('a late update snapshot cannot hide a newer update event or start an install', async (t) => {
  const loading = deferred();
  const env = await setup(t, { getStatus: () => loading.promise });
  env.emit(available);
  loading.resolve(idle);
  await settle();
  assert.equal(env.render().status.phase, 'available');
  assert.deepEqual(env.calls, []);
});

test('repeated update clicks share one request and a late reply cannot rewind download progress', async (t) => {
  const hold = deferred();
  const env = await setup(t, { getStatus: async () => available, install: () => hold.promise });
  const first = env.render().run('install');
  const second = env.render().run('install');
  assert.equal(first, second);
  await settle();
  assert.deepEqual(env.calls, ['install']);
  env.emit({ ...available, phase: 'downloading', progress: 63 });
  hold.resolve(available);
  await Promise.all([first, second]);
  const state = env.render();
  assert.equal(state.status.phase, 'downloading');
  assert.equal(state.status.progress, 63);
  assert.equal(state.busy, null);
});

test('an updater action rejection is visible and can be retried without automatic side effects', async (t) => {
  let fail = true;
  const env = await setup(t, { getStatus: async () => available, install: async () => {
    if (fail) throw new Error('download unavailable');
    return { ...available, phase: 'downloaded' };
  } });
  await env.render().run('install');
  assert.equal(env.render().status.phase, 'error');
  assert.match(env.render().status.message, /download unavailable/);
  fail = false;
  await env.render().run('install');
  assert.equal(env.render().status.phase, 'downloaded');
  assert.deepEqual(env.calls, ['install', 'install']);
});

test('automatic checks and failures stay quiet, but an available background update is visible', async (t) => {
  const env = await setup(t);
  for (const phase of ['checking', 'up-to-date', 'error', 'unsupported']) {
    assert.equal(env.shouldShowUpdateNotice({ ...idle, phase, background: true }), false);
  }
  assert.equal(env.shouldShowUpdateNotice({ ...available, background: true }), true);
  assert.equal(env.shouldShowUpdateNotice({ ...idle, phase: 'error', background: false }), true);
});

test('the Windows update button explains call termination before an explicit install click', async (t) => {
  const env = await setup(t);
  const actions = [];
  const list = env.notice({ status: available, busy: null, run: async (action) => { actions.push(action); } });
  assert.ok(list.some((node) => text(node) === '安装会退出应用并结束当前通话，随后重新启动。'));
  assert.deepEqual(actions, []);
  list.find((node) => node.type === 'button' && text(node) === '更新并重启').props.onClick();
  assert.deepEqual(actions, ['install']);
});

for (const mode of ['windows-portable', 'macos']) {
  test(`${mode} explicitly offers a manual download instead of promising an automatic restart`, async (t) => {
    const env = await setup(t);
    const actions = [];
    const list = env.notice({ status: { ...available, mode, canInstall: false }, busy: null, run: async (action) => { actions.push(action); } });
    assert.ok(list.some((node) => text(node) === '将打开官方安装包下载，下载后需手动安装。'));
    assert.equal(list.some((node) => node.type === 'button' && text(node).includes('重启')), false);
    list.find((node) => node.type === 'button' && text(node) === '下载新版（手动安装）').props.onClick();
    assert.deepEqual(actions, ['install']);
  });
}

test('download progress is bounded and install-in-progress cannot be clicked again', async (t) => {
  const env = await setup(t);
  const progress = env.notice({ status: { ...available, phase: 'downloading', progress: 130 }, busy: null, run: async () => {} });
  assert.equal(progress.find((node) => node.type === 'progress').props.value, 100);
  const installing = env.notice({ status: { ...available, phase: 'installing' }, busy: 'install', run: async () => {} });
  assert.ok(installing.filter((node) => node.type === 'button').every((node) => node.props.disabled));
});

test('retrying a download-only failure preserves the choice not to install or end the call', async (t) => {
  const env = await setup(t, { getStatus: async () => available, download: async () => { throw new Error('offline'); } });
  await env.render().run('download');
  const state = env.render();
  assert.equal(state.retryAction, 'download');
  const actions = [];
  const list = env.notice({ ...state, run: async (action) => { actions.push(action); } });
  assert.equal(list.some((node) => node.type === 'button' && text(node).includes('重启')), false);
  list.find((node) => node.type === 'button' && text(node) === '重试下载').props.onClick();
  assert.deepEqual(actions, ['download']);
});

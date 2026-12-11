const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDefaultConfig } = require('../shared/config.ts');
const { createUiHarness, nodes, text, settle, deferred } = require('./helpers/ui.cjs');

async function setup(t, options = {}) {
  const config = createDefaultConfig('fake-key');
  Object.assign(config, options.config || {});
  const reports = [];
  const connections = [];
  const actions = [];
  const listeners = {};
  let client;
  class ClientDouble {
    constructor(callbacks) { this.callbacks = callbacks; this.state = 'disconnected'; this.muted = false; this.cameraState = 'off'; this.screenState = 'off'; client = this; }
    getState() { return this.state; }
    stateChange(state) { this.state = state; this.callbacks.onConnectionChange(state); }
    setMicMuted(value) { this.muted = value; }
    updateSessionLive() {}
    async connect(value) { connections.push(value); }
    dispose() {}
    async disconnect() { this.stateChange('disconnected'); }
    async toggleCamera() {
      this.cameraState = this.cameraState === 'off' ? 'starting' : 'off';
      this.callbacks.onMediaStateChange?.('camera', this.cameraState);
      return false;
    }
    async toggleScreen() {
      this.screenState = this.screenState === 'off' ? 'starting' : 'off';
      this.callbacks.onMediaStateChange?.('screen', this.screenState);
      return false;
    }
  }
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const api = new Proxy({
    loadConfig: options.load || (async () => config),
    loadCustomAvatar: options.loadCustomAvatar || (async () => ({ dataUrl: null })),
    reportConnectionStatus: (report) => reports.push(report),
    showPetContextMenu: () => actions.push('context-menu'),
    setIgnoreMouseEvents: (ignore) => actions.push(['ignore-mouse', ignore]),
    toggleSettingsWindow: () => actions.push('settings'),
    getWindowVisibility: options.getWindowVisibility || (async () => true),
    getUpdateStatus: options.getUpdateStatus || (async () => ({ phase: 'idle', currentVersion: '1.0.2', mode: 'development', canInstall: false, message: '' })),
    setTopInteractive: (active) => actions.push(['top-interactive', active]),
  }, { get(target, key) {
    if (key in target) return target[key];
    if (String(key).startsWith('on')) return (listener) => { listeners[key] = listener; return () => { delete listeners[key]; }; };
    return () => {};
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    mosspuff: api, location: { search: '' }, setTimeout: () => 1, clearTimeout() {},
  } });
  const harness = createUiHarness(t, {
    './services/mossLiveClient': { MossLiveClient: ClientDouble },
    './components/FluffPetCanvas': { FluffPetCanvas: () => null },
    './components/CustomPetAvatar': { CustomPetAvatar: () => null },
  });
  t.after(() => { if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow); else delete globalThis.window; });
  const { App } = harness.load('src/App.tsx');
  const render = () => nodes(harness.render(App));
  render(); await settle(); render();
  client.stateChange('connected');
  return { client, render, reports, listeners, connections, actions };
}

test('a camera error reports the actual live connection instead of a fake disconnection', async (t) => {
  const env = await setup(t);
  env.client.callbacks.onError('camera permission denied');
  assert.equal(env.reports.at(-1).state, 'connected');
  assert.ok(env.render().some((node) => node.type === 'button' && node.props.title === '挂断'));
});

test('the mute indicator preserves the same choice as the client across reconnect', async (t) => {
  const env = await setup(t);
  env.render().find((node) => node.type === 'button' && node.props.title === '静音麦克风').props.onClick();
  await env.render().find((node) => node.type === 'button' && node.props.title === '挂断').props.onClick();
  env.client.stateChange('connected');
  assert.equal(env.client.muted, true);
  assert.ok(env.render().some((node) => node.type === 'button' && node.props.title === '取消静音'));
});

test('pending camera acquisition is shown as cancellable progress rather than an active camera', async (t) => {
  const env = await setup(t);
  await env.render().find((node) => node.type === 'button' && node.props.title === '开启摄像头').props.onClick();
  const pending = env.render().find((node) => node.type === 'button' && node.props.title?.includes('取消开启摄像头'));
  assert.ok(pending);
  assert.equal(pending.props['aria-busy'], true);
  await pending.props.onClick();
  assert.equal(env.client.cameraState, 'off');
  assert.ok(env.render().some((node) => node.type === 'button' && node.props.title === '开启摄像头'));
});

test('a delayed initial configuration cannot overwrite a newer config broadcast', async (t) => {
  const loading = deferred();
  const env = await setup(t, { load: () => loading.promise });
  env.listeners.onConfigChanged({ ...createDefaultConfig('fake-key'), petScale: 1.2 });
  env.render();
  loading.resolve(createDefaultConfig('fake-key'));
  await settle();
  assert.equal(env.render().find((node) => node.props.className === 'pet-body-stage').props.style.transform, 'translateX(-50%) scale(1.2)');
});

test('a connect command immediately after a save uses the just-broadcast configuration', async (t) => {
  const env = await setup(t);
  const updated = createDefaultConfig('new-fake-key');
  env.listeners.onConfigChanged(updated);
  env.listeners.onConnectCommand('connect');
  assert.equal(env.connections.length, 1);
  assert.equal(env.connections[0].providers[0].apiKey, 'new-fake-key');
});

test('a custom avatar decode failure restores the built-in pet with a visible explanation', async (t) => {
  const env = await setup(t, {
    config: { characterMode: 'custom' },
    loadCustomAvatar: async () => ({ dataUrl: 'data:image/png;base64,bad-image' }),
  });
  const avatar = env.render().find((node) => typeof node.props.onImageError === 'function');
  assert.ok(avatar);
  avatar.props.onImageError();
  const list = env.render();
  assert.equal(list.some((node) => typeof node.props.onImageError === 'function'), false);
  assert.ok(list.some((node) => node.props.role === 'status' && text(node).includes('已恢复内置形象')));
});

for (const source of ['camera', 'screen']) {
  for (const mediaState of ['starting', 'on']) {
    test(`switching the next provider cannot disable cancellation of ${source} while ${mediaState}`, async (t) => {
      const env = await setup(t);
      env.client[`${source}State`] = mediaState;
      env.client.callbacks.onMediaStateChange(source, mediaState);
      const next = createDefaultConfig('fake-key');
      next.activeProviderId = 'openai-realtime-default';
      env.listeners.onConfigChanged(next);
      const title = source === 'camera' ? '摄像头' : '屏幕';
      const button = env.render().find((node) => node.type === 'button' && node.props.title?.includes(title));
      assert.equal(button.props.disabled, false, 'an existing capture must remain controllable until it ends');
      await button.props.onClick();
      assert.equal(env.client[`${source}State`], 'off');
      const stopped = env.render().find((node) => node.type === 'button' && node.props.title?.includes(title));
      assert.equal(stopped.props.disabled, true, 'the selected non-video provider must not offer new capture');
    });
  }
}

for (const state of ['connecting', 'connected', 'paused']) {
  test(`switching providers while ${state} explains that the current connection is unchanged`, async (t) => {
    const env = await setup(t);
    env.client.stateChange(state);
    const next = createDefaultConfig('fake-key');
    next.activeProviderId = 'openai-realtime-default';
    env.listeners.onConfigChanged(next);
    assert.ok(env.render().some((node) => node.props.role === 'status' && text(node).includes('接口切换将在重新连接后生效')));
    assert.equal(env.client.getState(), state);
    assert.equal(env.connections.length, 0, 'a profile change must not start a new call');
  });
}

for (const characterMode of ['devil', 'custom']) {
  test(`right-clicking the ${characterMode} pet opens the native menu and keeps the click target interactive`, async (t) => {
    const env = await setup(t, {
      config: { characterMode },
      loadCustomAvatar: async () => ({ dataUrl: 'data:image/png;base64,test-avatar' }),
    });
    let prevented = false;
    env.render().find((node) => typeof node.props.onContextMenu === 'function').props.onContextMenu({ preventDefault() { prevented = true; }, stopPropagation() {} });
    assert.equal(prevented, true);
    assert.ok(env.actions.includes('context-menu'));
    assert.ok(env.actions.some((action) => Array.isArray(action) && action[0] === 'ignore-mouse' && action[1] === false));
    assert.equal(env.actions.includes('settings'), false);
    assert.equal(env.render().some((node) => node.props.id === 'quick-expressions'), false);
  });
}

test('an update notice owns the top hit area while automatic check failures stay quiet', async (t) => {
  const base = { currentVersion: '1.0.2', mode: 'windows-installer', canInstall: true, background: true };
  const env = await setup(t, { getUpdateStatus: async () => ({ ...base, phase: 'error', message: 'Offline automatic check' }) });
  assert.equal(env.render().some((node) => node.props.compact === true), false);
  env.listeners.onUpdateStatusChanged({ ...base, phase: 'available', latestVersion: '1.0.3', message: 'New update' });
  const notice = env.render().find((node) => node.props.compact === true);
  assert.ok(notice);
  assert.deepEqual(env.actions.filter((action) => Array.isArray(action) && action[0] === 'top-interactive').at(-1), ['top-interactive', true]);
  notice.props.onDismiss();
  assert.equal(env.render().some((node) => node.props.compact === true), false);
  assert.deepEqual(env.actions.filter((action) => Array.isArray(action) && action[0] === 'top-interactive').at(-1), ['top-interactive', false]);
});

test('native visibility events beat an older initial read and suppress hidden audio animation updates', async (t) => {
  const visibility = deferred();
  const env = await setup(t, { getWindowVisibility: () => visibility.promise });
  env.listeners.onWindowVisibilityChanged(false);
  visibility.resolve(true);
  await settle();
  let canvas = env.render().find((node) => Object.hasOwn(node.props, 'visible'));
  assert.equal(canvas.props.visible, false);
  env.client.callbacks.onAudioLevel(0.9);
  canvas = env.render().find((node) => Object.hasOwn(node.props, 'visible'));
  assert.equal(canvas.props.audioLevel, 0);
  assert.equal(env.client.getState(), 'connected', 'hiding visual animation must not end the call');
  env.listeners.onWindowVisibilityChanged(true);
  env.render();
  env.client.callbacks.onAudioLevel(0.6);
  assert.equal(env.render().find((node) => Object.hasOwn(node.props, 'visible')).props.audioLevel, 0.6);
});

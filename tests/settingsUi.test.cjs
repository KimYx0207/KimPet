const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDefaultConfig } = require('../shared/config.ts');
const { createUiHarness, nodes, text, disabled, settle, deferred } = require('./helpers/ui.cjs');

async function setup(t, options = {}) {
  const initial = createDefaultConfig();
  initial.providers = ['first', 'second', 'third'].map((id) => ({ id, name: id, protocol: 'moss-live', baseUrl: 'wss://example.invalid', apiKey: `fake-${id}`, model: 'test-model' }));
  initial.activeProviderId = 'third';
  if (options.config) Object.assign(initial, options.config);
  let persisted = initial;
  const listeners = {};
  const saves = [];
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const api = new Proxy({
    loadConfig: options.load || (async () => structuredClone(persisted)),
    loadCustomAvatar: options.loadCustomAvatar || (async () => ({ dataUrl: null })),
    pickCustomAvatar: options.pickCustomAvatar || (async () => ({ ok: false, canceled: true })),
    getScreenSources: options.getScreenSources || (async () => []),
    setPreferredScreenSource: options.setPreferredScreenSource || (async () => {}),
    getConnectionStatus: options.getConnectionStatus || (async () => ({ state: 'disconnected' })),
    getUpdateStatus: async () => ({ phase: 'idle', currentVersion: '1.0.2', mode: 'development', canInstall: false, message: '' }),
    saveConfig: async (patch) => {
      saves.push(patch);
      if (options.save) await options.save(patch);
      persisted = { ...persisted, ...patch };
      listeners.onConfigChanged?.(structuredClone(persisted));
      return structuredClone(persisted);
    },
  }, { get(target, key) {
    if (key in target) return target[key];
    if (String(key).startsWith('on')) return (cb) => { listeners[key] = cb; return () => { delete listeners[key]; }; };
    return () => {};
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { mosspuff: api, setTimeout: () => 1, clearTimeout() {} } });
  const harness = createUiHarness(t);
  t.after(() => { if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow); else delete globalThis.window; });
  const { SettingsWindowApp } = harness.load('src/components/SettingsDrawer.tsx');
  const render = () => nodes(harness.render(SettingsWindowApp));
  render();
  await settle();
  return { render, saves, api, listeners, getPersisted: () => persisted };
}

const keyInput = (list) => list.find((node) => node.type === 'input' && node.props.id === 'provider-key');
const saveButton = (list) => list.find((node) => node.type === 'button' && /保存配置|已保存|保存中/.test(text(node)));

test('an unrelated autosave cannot replace unsaved provider credentials', async (t) => {
  const env = await setup(t);
  keyInput(env.render()).props.onChange({ target: { value: 'unsaved-fake-key' } });
  env.render().find((node) => node.type === 'button' && text(node).startsWith('积极')).props.onClick();
  await settle();
  assert.equal(keyInput(env.render()).props.value, 'unsaved-fake-key');
  assert.equal(env.getPersisted().providers[2].apiKey, 'fake-third');
});

test('deleting an inactive provider preserves the selected provider', async (t) => {
  const env = await setup(t);
  const pill = env.render().find((node) => node.props.className?.startsWith('provider-pill') && text(node) === 'second');
  nodes(pill).find((node) => node.props.className === 'provider-del-btn').props.onClick({ stopPropagation() {} });
  await settle();
  assert.equal(env.getPersisted().activeProviderId, 'third');
});

test('settings cannot be written while the initial config is still loading', async (t) => {
  const loading = deferred();
  const env = await setup(t, { load: () => loading.promise });
  const list = env.render();
  assert.equal(disabled(keyInput(list)), true);
  assert.equal(disabled(saveButton(list)), true);
  loading.resolve(createDefaultConfig());
  await settle();
  assert.equal(disabled(keyInput(env.render())), false);
});

test('save failure preserves the edited draft, reports an error and permits retry', async (t) => {
  let fail = true;
  const env = await setup(t, { save: async () => { if (fail) throw new Error('disk unavailable'); } });
  keyInput(env.render()).props.onChange({ target: { value: 'retry-fake-key' } });
  await assert.doesNotReject(async () => saveButton(env.render()).props.onClick());
  await settle();
  const list = env.render();
  assert.equal(keyInput(list).props.value, 'retry-fake-key');
  assert.ok(list.some((node) => node.props.role === 'alert' && text(node).includes('disk unavailable')));
  fail = false;
  await saveButton(env.render()).props.onClick();
  await settle();
  assert.equal(env.getPersisted().providers[2].apiKey, 'retry-fake-key');
});

test('repeated save clicks share one pending transaction and expose saving state', async (t) => {
  const saving = deferred();
  const env = await setup(t, { save: () => saving.promise });
  keyInput(env.render()).props.onChange({ target: { value: 'pending-fake-key' } });
  const handler = saveButton(env.render()).props.onClick;
  const first = handler();
  const second = handler();
  assert.equal(env.saves.length, 1);
  assert.equal(disabled(saveButton(env.render())), true);
  saving.resolve();
  await Promise.all([first, second]);
  await settle();
  assert.equal(env.saves.length, 1);
});

test('refreshing after a selected window closes requires a new source selection', async (t) => {
  let sources = [{ id: 'window:7', name: 'A selected window' }, { id: 'screen:0', name: 'Display' }];
  const selected = [];
  const env = await setup(t, {
    getScreenSources: async () => sources,
    setPreferredScreenSource: async (id) => { selected.push(id); },
  });
  env.render().find((node) => node.props.id === 'settings-tab-persona').props.onClick();
  env.render(); await settle();
  env.render().find((node) => node.props.id === 'screen-source').props.onChange({ target: { value: 'window:7' } });
  await settle();
  assert.equal(env.render().find((node) => node.props.id === 'screen-source').props.value, 'window:7');
  sources = [{ id: 'screen:0', name: 'Display' }];
  env.render().find((node) => node.type === 'button' && text(node) === '刷新画面列表').props.onClick();
  env.render(); await settle();
  const list = env.render();
  assert.equal(list.find((node) => node.props.id === 'screen-source').props.value, '');
  assert.ok(list.some((node) => node.props.role === 'status' && text(node).includes('原共享窗口已关闭')));
  assert.deepEqual(selected, ['window:7'], 'do not silently restore full-display capture in the main process');
});

test('an unsuccessful avatar import retains the previous image and reports the failure', async (t) => {
  const original = 'data:image/png;base64,previous-avatar';
  const env = await setup(t, {
    config: { characterMode: 'custom' },
    loadCustomAvatar: async () => ({ dataUrl: original }),
    pickCustomAvatar: async () => ({ ok: false, error: 'Image could not be decoded' }),
  });
  env.render().find((node) => node.props.id === 'settings-tab-look').props.onClick();
  await env.render().find((node) => node.type === 'button' && text(node).includes('更换图片')).props.onClick();
  const list = env.render();
  assert.equal(list.find((node) => node.type === 'img').props.src, original);
  assert.ok(list.some((node) => node.props.role === 'status' && text(node).includes('Image could not be decoded')));
});

test('keyboard tab navigation activates and focuses the requested setting category', async (t) => {
  const env = await setup(t);
  const focused = [];
  let prevented = 0;
  const press = (key) => {
    const handler = env.render().find((node) => node.props.role === 'tablist').props.onKeyDown;
    assert.equal(typeof handler, 'function');
    handler({
      key,
      preventDefault: () => { prevented += 1; },
      currentTarget: { querySelector: (selector) => ({ focus: () => focused.push(selector) }) },
    });
  };
  press('ArrowRight');
  assert.equal(env.render().find((node) => node.props.id === 'settings-tab-persona').props['aria-selected'], true);
  press('End');
  assert.equal(env.render().find((node) => node.props.id === 'settings-tab-look').props['aria-selected'], true);
  press('Home');
  assert.equal(env.render().find((node) => node.props.id === 'settings-tab-connect').props['aria-selected'], true);
  assert.equal(prevented, 3);
  assert.deepEqual(focused, ['#settings-tab-persona', '#settings-tab-look', '#settings-tab-connect']);
});

test('a provider without video support does not enumerate screen capture sources', async (t) => {
  let requests = 0;
  const env = await setup(t, {
    config: { providers: [{ id: 'openai', name: 'OpenAI', protocol: 'openai-realtime', baseUrl: 'wss://example.invalid', apiKey: 'fake-key', model: 'test-model' }], activeProviderId: 'openai' },
    getScreenSources: async () => { requests += 1; return []; },
  });
  env.render().find((node) => node.props.id === 'settings-tab-persona').props.onClick();
  env.render(); await settle();
  assert.equal(requests, 0);
  assert.equal(env.render().some((node) => node.props.id === 'screen-source'), false);
});

test('a late initial connection read cannot replace a newer live status event', async (t) => {
  const loading = deferred();
  const env = await setup(t, { getConnectionStatus: () => loading.promise });
  env.listeners.onConnectionStatusChanged({ state: 'connected', detail: 'Current online session' });
  loading.resolve({ state: 'disconnected', detail: 'Old disconnected session' });
  await settle();
  const list = env.render();
  assert.ok(list.some((node) => node.type === 'button' && text(node) === '断开连接'));
  assert.ok(list.some((node) => node.props.className === 'conn-text' && text(node) === 'Current online session'));
});

test('a late initial avatar read cannot replace a newly imported image event', async (t) => {
  const loading = deferred();
  const env = await setup(t, { config: { characterMode: 'custom' }, loadCustomAvatar: () => loading.promise });
  const imported = 'data:image/png;base64,new-avatar';
  env.listeners.onCustomAvatarChanged(imported);
  loading.resolve({ dataUrl: 'data:image/png;base64,old-avatar' });
  await settle();
  env.render().find((node) => node.props.id === 'settings-tab-look').props.onClick();
  assert.equal(env.render().find((node) => node.type === 'img').props.src, imported);
});

test('speech interruption defaults on and changing it saves the selected preference', async (t) => {
  const env = await setup(t);
  const control = env.render().find((node) => node.props.id === 'interrupt-on-speech');
  assert.equal(control.props.checked, true);
  control.props.onChange({ target: { checked: false } });
  await settle();
  assert.equal(env.getPersisted().interruptOnSpeech, false);
  assert.equal(env.render().find((node) => node.props.id === 'interrupt-on-speech').props.checked, false);
});

test('a saved speech interruption choice is loaded without being reset to its default', async (t) => {
  const env = await setup(t, { config: { interruptOnSpeech: false } });
  assert.equal(env.render().find((node) => node.props.id === 'interrupt-on-speech').props.checked, false);
  assert.deepEqual(env.saves, []);
});

test('OpenAI does not display the MOSS-specific speech interruption switch', async (t) => {
  const env = await setup(t, { config: {
    providers: [{ id: 'openai', name: 'OpenAI', protocol: 'openai-realtime', baseUrl: 'wss://example.invalid', apiKey: 'fake-key', model: 'test-model' }], activeProviderId: 'openai',
  } });
  assert.equal(env.render().some((node) => node.props.id === 'interrupt-on-speech'), false);
});

test('MOSS memory uses a separate local ID per profile and keeps it until confirmed reset', async (t) => {
  const env = await setup(t);
  const toggle = () => env.render().find(node => node.props.id === 'moss-memory');
  const save = async () => { await saveButton(env.render()).props.onClick(); await settle(); };
  const check = checked => toggle().props.onChange({ target: { checked } });
  const saved = index => env.getPersisted().providers[index].mossMemory;
  const reset = () => env.render().find(node => node.type === 'button' && text(node) === '重置记忆身份').props.onClick();
  assert.equal(toggle().props.checked, false);
  check(true);
  assert.equal(saved(2), undefined);
  await save();
  const first = saved(2).userId;
  assert.ok(first);
  check(false);
  await save();
  assert.equal(saved(2).enabled, false);
  check(true);
  await save();
  assert.equal(saved(2).userId, first);
  window.confirm = () => false;
  reset();
  await save();
  assert.equal(saved(2).userId, first);
  window.confirm = () => true;
  reset();
  await save();
  assert.notEqual(saved(2).userId, first);
  env.render().find(node => node.props.className === 'provider-select-btn' && text(node) === 'second').props.onClick();
  await settle();
  assert.equal(toggle().props.checked, false);
  check(true);
  await save();
  assert.notEqual(saved(1).userId, saved(2).userId);
  env.render().find(node => node.props.id === 'provider-url').props.onChange({ target: { value: 'wss://new.test?user=external' } });
  assert.equal(toggle().props.checked, false);
  assert.equal(disabled(toggle()), true);
  env.render().find(node => node.props.id === 'provider-protocol').props.onChange({ target: { value: 'openai-realtime' } });
  await settle();
  assert.equal(toggle(), undefined);
});

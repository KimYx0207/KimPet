const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

function fixture(t, raw) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimpet-config-'));
  const file = path.join(dir, 'mosspuff-config.json');
  if (raw !== undefined) fs.writeFileSync(file, typeof raw === 'string' ? raw : JSON.stringify(raw));
  const load = Module._load;
  const target = require.resolve('../electron/config.ts');
  delete require.cache[target];
  Module._load = function (id, parent, main) {
    return id === 'electron' ? { app: { getPath: () => dir } } : load.call(this, id, parent, main);
  };
  let config;
  try { config = require(target); } finally { Module._load = load; }
  t.after(() => { delete require.cache[target]; fs.rmSync(dir, { recursive: true, force: true }); });
  return { ...config, file };
}

test('an explicit empty provider key never inherits a different provider legacy key', (t) => {
  const f = fixture(t, { apiKey: 'fake-moss-key', activeProviderId: 'openai', providers: [
    { id: 'moss', name: 'MOSS', protocol: 'moss-live', apiKey: 'fake-moss-key', model: 'moss-live-1.1', baseUrl: 'wss://api.mosi.cn/v1/realtime' },
    { id: 'openai', name: 'OpenAI', protocol: 'openai-realtime', apiKey: '', model: 'existing-model', baseUrl: 'wss://api.openai.com/v1/realtime' },
  ] });
  const cfg = f.loadConfig();
  assert.equal(cfg.apiKey, '');
  assert.equal(cfg.model, 'existing-model');
  assert.equal(f.getActiveProvider(cfg).apiKey, '');
});

for (const raw of ['null', '[]', '{broken', JSON.stringify({ providers: [null, 3, {}], petScale: 'invalid', showSubtitles: 'false' })]) {
  test(`malformed saved data remains loadable: ${raw}`, (t) => {
    const f = fixture(t, raw);
    const cfg = f.loadConfig();
    assert.ok(cfg.providers.length > 0);
    assert.equal(typeof cfg.providers[0].id, 'string');
    assert.equal(typeof cfg.showSubtitles, 'boolean');
    assert.ok(Number.isFinite(cfg.petScale));
  });
}

test('legacy key migrates only to the default MOSS profile and keeps existing model', (t) => {
  const f = fixture(t, { apiKey: 'fake-legacy-key', model: 'user-moss-model' });
  const cfg = f.loadConfig();
  assert.equal(cfg.providers[0].apiKey, 'fake-legacy-key');
  assert.equal(cfg.providers[0].model, 'user-moss-model');
  assert.equal(cfg.providers.find(p => p.protocol === 'openai-realtime').apiKey, '');
});

test('bad saved enum/numeric fields cannot cross the config boundary', (t) => {
  const f = fixture(t, { characterMode: 'unknown', wakePolicy: 'invalid', idleTimeoutS: -3, petScale: 99, alwaysOnTop: 'yes' });
  const cfg = f.loadConfig();
  assert.equal(cfg.characterMode, 'devil');
  assert.equal(cfg.wakePolicy, 'speech_and_vision');
  assert.equal(cfg.idleTimeoutS, 20);
  assert.equal(cfg.petScale, 1.4);
  assert.equal(cfg.alwaysOnTop, true);
});

test('a failed disk write preserves the previous complete configuration', (t) => {
  const f = fixture(t, { personaName: 'Existing', apiKey: 'fake-existing-key' });
  const before = fs.readFileSync(f.file, 'utf8');
  const write = fs.writeFileSync;
  fs.writeFileSync = (file, data, ...args) => { write(file, String(data).slice(0, 5), ...args); throw new Error('disk full'); };
  try { assert.throws(() => f.saveConfig({ personaName: 'New' }), /disk full/); }
  finally { fs.writeFileSync = write; }
  assert.equal(fs.readFileSync(f.file, 'utf8'), before);
});

test('saving an invalid patch retains a usable normalized config without unknown properties', (t) => {
  const f = fixture(t, { personaName: 'Existing' });
  const cfg = f.saveConfig({ providers: [null], characterMode: 'bad', unexpected: 'not-config' });
  assert.ok(cfg.providers.length > 0);
  assert.equal(cfg.characterMode, 'devil');
  assert.equal(Object.hasOwn(cfg, 'unexpected'), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file, 'utf8')), cfg);
});

test('MOSS memory is opt-in, survives a reload and stays bound to the saved endpoint', (t) => {
  const f = fixture(t, { apiKey: 'legacy-test-key' });
  const { providers } = f.loadConfig();
  const provider = providers[0];
  assert.equal(provider.mossMemory, undefined);
  const memory = { enabled: true, userId: crypto.randomUUID(), baseUrl: provider.baseUrl };
  provider.mossMemory = memory;
  f.saveConfig({ providers });
  assert.deepEqual(f.loadConfig().providers[0].mossMemory, memory);
  f.saveConfig({ showSubtitles: false });
  assert.deepEqual(f.loadConfig().providers[0].mossMemory, memory);
  for (const patch of [
    { protocol: 'openai-realtime' }, { protocol: 'custom-ws' }, { baseUrl: 'wss://another.test' },
    { mossMemory: { ...memory, userId: 'untrusted' } },
    ...['ws://plain.test', 'wss://example.test?user=other', 'invalid'].map(baseUrl => ({
      baseUrl, mossMemory: { ...memory, baseUrl },
    })),
  ]) {
    const saved = f.saveConfig({ providers: [{ ...provider, ...patch }] });
    assert.equal(saved.providers[0].mossMemory, undefined);
  }
  const malformed = { ...memory, enabled: 'true' };
  assert.equal(f.saveConfig({ providers: [{ ...provider, mossMemory: malformed }] }).providers[0].mossMemory.enabled, false);
});

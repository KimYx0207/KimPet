const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SettingsDraft } = require('../src/application/settingsDraft.ts');
const { createDefaultConfig } = require('../shared/config.ts');
const { deferred, settle } = require('./helpers/ui.cjs');

test('a late save acknowledgement cannot roll back a newer cross-window update', async () => {
  const saving = deferred();
  const base = createDefaultConfig();
  const draft = new SettingsDraft(() => saving.promise);
  draft.receive(base);
  const pending = draft.savePatch({ personaName: 'saved-name' });
  draft.receive({ ...base, personaName: 'saved-name', petScale: 1.2 });
  saving.resolve({ ...base, personaName: 'saved-name' });
  await pending;
  assert.equal(draft.getSnapshot().config.petScale, 1.2);
  assert.equal(draft.getSnapshot().dirty, false);
});

test('editing during a save retains the newer unsaved text after the earlier write completes', async () => {
  const saving = deferred();
  const base = createDefaultConfig();
  const draft = new SettingsDraft(() => saving.promise);
  draft.receive(base);
  draft.update({ personaPrompt: 'first edit' });
  const pending = draft.save();
  draft.update({ personaPrompt: 'second edit' });
  saving.resolve({ ...base, personaPrompt: 'first edit' });
  await pending;
  assert.equal(draft.getSnapshot().config.personaPrompt, 'second edit');
  assert.equal(draft.getSnapshot().dirty, true);
});

test('automatic edits queue behind the current write without parallel disk operations', async () => {
  const first = deferred();
  let persisted = createDefaultConfig();
  const calls = [];
  const draft = new SettingsDraft(async (patch) => {
    calls.push(patch);
    if (calls.length === 1) await first.promise;
    persisted = { ...persisted, ...patch };
    return persisted;
  });
  draft.receive(persisted);
  const one = draft.savePatch({ themeId: 'pearl-fluff' });
  const two = draft.savePatch({ petScale: 1.2 });
  assert.equal(calls.length, 1);
  first.resolve();
  assert.equal(await one, true);
  assert.equal(await two, true);
  assert.deepEqual(calls, [{ themeId: 'pearl-fluff' }, { petScale: 1.2 }]);
  assert.equal(draft.getSnapshot().dirty, false);
});

test('a late initial read does not replace a newer configuration broadcast', async () => {
  const loading = deferred();
  const base = createDefaultConfig();
  const draft = new SettingsDraft(async () => base);
  const read = draft.load(() => loading.promise);
  draft.receive({ ...base, personaName: 'newer-name' });
  loading.resolve(base);
  await read;
  assert.equal(draft.getSnapshot().config.personaName, 'newer-name');
});

test('a failed initial read stays unavailable and never persists fallback settings', async () => {
  let writes = 0;
  const draft = new SettingsDraft(async () => { writes++; return createDefaultConfig(); });
  await draft.load(async () => { throw new Error('cannot read'); });
  assert.equal(await draft.savePatch({ personaName: 'fallback edit' }), false);
  await settle();
  assert.equal(writes, 0);
  assert.equal(draft.getSnapshot().ready, false);
  assert.match(draft.getSnapshot().error, /cannot read/);
});

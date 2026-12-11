const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

test('preload ignores queued transport messages from earlier connections and after disconnect', () => {
  const ipc = new EventEmitter();
  const sent = [];
  ipc.send = (...args) => sent.push(args);
  ipc.invoke = async () => undefined;
  let api;
  const load = Module._load;
  const target = require.resolve('../electron/preload.ts');
  delete require.cache[target];
  Module._load = function (id, parent, main) {
    return id === 'electron' ? { ipcRenderer: ipc, contextBridge: { exposeInMainWorld: (_key, value) => { api = value; } }, webFrame: { setZoomFactor() {} } } : load.call(this, id, parent, main);
  };
  try { require(target); } finally { Module._load = load; }
  const received = [];
  const unsubscribe = api.onMossJson(value => received.push(value));
  api.mossConnect({ apiKey: 'fake-first' });
  const first = sent.at(-1)[1].connectionId;
  api.mossConnect({ apiKey: 'fake-second' });
  const second = sent.at(-1)[1].connectionId;
  assert.ok(first && second && first !== second, 'each attempt needs its own identity');
  ipc.emit('moss:json', {}, { connectionId: first, data: { action: 'old' } });
  ipc.emit('moss:json', {}, { connectionId: second, data: { action: 'current' } });
  api.mossDisconnect();
  ipc.emit('moss:json', {}, { connectionId: second, data: { action: 'late' } });
  assert.deepEqual(received, [{ action: 'current' }]);
  unsubscribe();
  assert.equal(ipc.listenerCount('moss:json'), 0);
});

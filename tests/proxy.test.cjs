const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

function fixture() {
  class Socket extends EventEmitter {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    static instances = [];
    constructor(url, options) { super(); this.url = url; this.options = options; this.readyState = 0; this.bufferedAmount = 0; this.sent = []; Socket.instances.push(this); }
    close() { this.readyState = 3; }
    terminate() { this.readyState = 3; }
    send(data) { this.sent.push(data); }
  }
  const load = Module._load;
  const target = require.resolve('../electron/mossProxy.ts');
  delete require.cache[target];
  Module._load = function(id, parent, main) { return id === 'ws' ? Socket : load.call(this, id, parent, main); };
  let Proxy;
  try { Proxy = require(target).MossLiveProxy; } finally { Module._load = load; }
  const errors = [], opened = [], json = [];
  const proxy = new Proxy({ onOpen: (...args) => opened.push(args), onJson: (...args) => json.push(args), onBinary() {}, onClose() {}, onError: message => errors.push(message) });
  return { proxy, Socket, errors, opened, json };
}

test('cancelling a real connecting ws does not crash the process with an unhandled error', () => {
  const result = spawnSync(process.execPath, ['--require', './tests/register-ts.cjs', '-e', `
    const http = require('node:http');
    const {MossLiveProxy} = require('./electron/mossProxy.ts');
    const server = http.createServer();
    server.listen(0, '127.0.0.1', () => {
      const proxy = new MossLiveProxy({ onOpen(){}, onJson(){}, onBinary(){}, onClose(){}, onError(){} });
      proxy.connect({apiKey:'fake-test-key',baseUrl:'ws://127.0.0.1:'+server.address().port});
      proxy.forceClose();
      setTimeout(() => server.close(), 20);
    });
  `], { cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
});

test('an old rejected handshake body cannot report an error after another connection starts', () => {
  const f = fixture();
  f.proxy.connect({ apiKey: 'fake-a' });
  const old = f.Socket.instances[0];
  const response = Object.assign(new EventEmitter(), { statusCode: 401 });
  old.emit('unexpected-response', {}, response);
  f.proxy.connect({ apiKey: 'fake-b' });
  response.emit('data', Buffer.from('old failure'));
  response.emit('end');
  assert.deepEqual(f.errors, []);
  f.proxy.forceClose();
});

test('OpenAI profiles use their own endpoint/model defaults and no forced beta header', () => {
  const f = fixture();
  f.proxy.connect({ apiKey: 'fake-openai', protocol: 'openai-realtime' });
  const socket = f.Socket.instances[0];
  assert.equal(new URL(socket.url).hostname, 'api.openai.com');
  assert.equal(socket.options.headers['OpenAI-Beta'], undefined);
  f.proxy.forceClose();
});

test('transport events preserve the connection identity supplied by the bridge', () => {
  const f = fixture();
  f.proxy.connect({ apiKey: 'fake-a', connectionId: 'connection-a' });
  const socket = f.Socket.instances[0];
  socket.readyState = f.Socket.OPEN;
  socket.emit('open');
  socket.emit('message', Buffer.from('{"action":"test"}'), false);
  assert.deepEqual(f.opened, [['connection-a']]);
  assert.deepEqual(f.json, [[{ action: 'test' }, 'connection-a']]);
  f.proxy.forceClose();
});

test('the explicit model field wins over an old model query while preserving routing parameters', () => {
  const f = fixture();
  f.proxy.connect({ apiKey: 'fake-a', baseUrl: 'wss://example.test/realtime?model=old&route=tenant', model: 'selected-model' });
  const url = new URL(f.Socket.instances[0].url);
  assert.equal(url.searchParams.get('model'), 'selected-model');
  assert.equal(url.searchParams.get('route'), 'tenant');
  f.proxy.forceClose();
});

test('an invalid WebSocket constructor option reports the current connection error instead of throwing', () => {
  const target = require.resolve('../electron/mossProxy.ts'); delete require.cache[target];
  const { MossLiveProxy } = require(target);
  const errors = [];
  const proxy = new MossLiveProxy({ onOpen() {}, onJson() {}, onBinary() {}, onClose() {}, onError: (...args) => errors.push(args) });
  assert.doesNotThrow(() => proxy.connect({ apiKey: 'fake-a', baseUrl: 'ws://127.0.0.1:1/#fragment', connectionId: 'invalid-session' }));
  assert.equal(errors.length, 1);
  assert.equal(errors[0][1], 'invalid-session');
  proxy.forceClose();
});

test('congestion drops video but preserves the negotiated microphone sample sequence', () => {
  const f = fixture(); f.proxy.connect({ apiKey: 'fake-moss' });
  const socket = f.Socket.instances[0]; socket.readyState = f.Socket.OPEN;
  f.proxy.sendJson({ action: 'media.mode', binary_protocol: 'tagged-v1' });
  socket.bufferedAmount = 600 * 1024;
  assert.equal(f.proxy.sendBinary(new Uint8Array([5, 1, 2])), false);
  assert.equal(f.proxy.sendBinary(new Uint8Array([6, 1, 2])), false);
  assert.equal(f.proxy.sendBinary(new Uint8Array([0, 1, 2])), true);
  assert.equal(socket.sent.filter(value => Buffer.isBuffer(value)).length, 1);
  f.proxy.forceClose();
});

test('untagged PCM whose first byte resembles a video tag is not dropped', () => {
  const f = fixture(); f.proxy.connect({ apiKey: 'fake-moss' });
  const socket = f.Socket.instances[0]; socket.readyState = f.Socket.OPEN; socket.bufferedAmount = 600 * 1024;
  assert.equal(f.proxy.sendBinary(new Uint8Array([5, 1, 2])), true);
  f.proxy.forceClose();
});

for (const protocol of ['moss-live', 'openai-realtime']) {
  test(`sustained ${protocol} congestion stops with a connection error instead of silent audio loss or unlimited buffering`, () => {
    const f = fixture(); f.proxy.connect({ apiKey: 'fake-test', protocol, connectionId: 'congested' });
    const socket = f.Socket.instances[0]; socket.readyState = f.Socket.OPEN; socket.bufferedAmount = 3 * 1024 * 1024;
    const sent = protocol === 'moss-live'
      ? f.proxy.sendBinary(new Uint8Array([0, 1, 2]))
      : f.proxy.sendJson({ type: 'input_audio_buffer.append', audio: 'AAAA' });
    assert.equal(sent, false);
    assert.equal(socket.readyState, f.Socket.CLOSED);
    assert.equal(f.errors.length, 1);
    assert.match(f.errors[0], /网络.*重连/);
    f.proxy.forceClose();
  });
}

test('MOSS sends the memory ID in the WebSocket URL and leaves the scope to attach_session', () => {
  const f = fixture();
  const user = crypto.randomUUID();
  f.proxy.connect({ apiKey: 'fake-moss', protocol: 'moss-live', user, baseUrl: 'https://example.test/realtime?route=one' });
  const url = new URL(f.Socket.instances[0].url);
  assert.equal(url.protocol, 'wss:');
  assert.equal(url.searchParams.get('route'), 'one');
  assert.deepEqual(url.searchParams.getAll('user'), [user]);
  assert.equal(url.searchParams.has('memory_scope'), false);
  f.proxy.forceClose();
});

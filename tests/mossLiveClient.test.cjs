const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { deferred, settle, installClientEnvironment, callbacks, config, negotiated } = require('./helpers/client.cjs');

// This suite tests the real client's protocol and lifecycle with controlled
// service doubles. videoStreamer/audioPlayer have separate real-service suites.
const players = [];
const videos = [];
let videoStart;
class PlayerDouble {
  constructor(cb) { this.cb = cb; this.stops = []; this.contexts = []; this.binary = []; this.direct = []; players.push(this); }
  async init() {}
  stopAll() { this.stopAllCount = (this.stopAllCount || 0) + 1; }
  dispose() { this.disposed = true; }
  enqueueContext(meta) { this.contexts.push(meta); }
  enqueuePcmBinary(bytes) { this.binary.push(bytes); }
  enqueueDirectPcm(bytes, rate) { this.direct.push({ bytes, rate }); }
  markAudioDone(run, turn) { this.done = [run, turn]; }
  stopResponse(run, turn) { this.stops.push([run, turn]); this.cb.onPlaybackStopped(run, turn, 125); }
}
class VideoDouble {
  constructor(options) { this.options = options; this.running = false; this.stopped = 0; videos.push(this); }
  isRunning() { return this.running; }
  async start(params) { this.params = params; await videoStart(this); this.running = true; return {}; }
  stop() { this.stopped += 1; this.running = false; }
}
const audioModule = require('../src/services/audioPlayer.ts');
const videoModule = require('../src/services/videoStreamer.ts');
audioModule.RealtimeAudioPlayer = PlayerDouble;
videoModule.MossVideoStreamer = VideoDouble;
const { MossLiveClient } = require('../src/services/mossLiveClient.ts');
// Compiled TS imports reference the module exports, so keep these doubles for
// this isolated test process; Node runs other test files in separate processes.
beforeEach(() => { players.length = 0; videos.length = 0; videoStart = async () => {}; });

async function setup(t, options = {}) {
  const env = installClientEnvironment(t);
  const { handlers, observed } = callbacks();
  const client = new MossLiveClient(handlers);
  t.after(() => {
    try { client.dispose(); } finally { env.restore(); }
  });
  await client.connect({ ...config, ...options });
  env.emit('Open');
  if (env.calls.connect.protocol !== 'openai-realtime') {
    env.emit('Json', { action: 'session_attached', data: { session_id: 'session-test' } });
  }
  return { ...env, client, observed, player: players[0] };
}
function receive(env, action, data = {}) { env.emit('Json', { action, data }); }
function readyVideo(env, params = negotiated) {
  receive(env, 'media.configured', { video: { stream: params } });
  receive(env, 'session.resumed');
}
const configs = (env) => env.json.filter((p) => p.action === 'media.configure');

test('requests HD, retries once at 1280, and uses the returned lower parameters for both streams', async (t) => {
  const env = await setup(t);
  assert.deepEqual(configs(env).map((p) => p.video.stream), [{
    codecs: ['vp8', 'vp9', 'h264'], fps: 5, bitrate_kbps: 2000, max_long_side: 1920,
  }]);
  receive(env, 'media.configured', { error: 'HD unavailable' });
  assert.deepEqual(configs(env).at(-1).video.stream, {
    codecs: ['vp8', 'vp9', 'h264'], fps: 5, bitrate_kbps: 1200, max_long_side: 1280,
  });
  readyVideo(env);
  assert.equal(await env.client.toggleCamera(), true);
  assert.equal(await env.client.toggleScreen(), true);
  assert.deepEqual(videos.map((v) => v.params), [negotiated, negotiated]);
  assert.equal(env.client.isCameraActive(), true);
  assert.equal(env.client.isScreenActive(), true);
  await env.client.toggleCamera();
  assert.equal(env.client.isCameraActive(), false);
  assert.equal(env.client.isScreenActive(), true);
});

test('negotiation failure is bounded and preserves voice; a new connection gets one fresh retry', async (t) => {
  const env = await setup(t);
  receive(env, 'media.configured', { error: 'first' });
  receive(env, 'media.configured', { error: 'second' });
  receive(env, 'media.configured', { error: 'third' });
  assert.equal(configs(env).length, 2);
  receive(env, 'session.updated');
  await settle();
  assert.equal(env.client.getState(), 'connected');
  assert.equal(await env.client.toggleScreen(), false);
  assert.equal(env.micRequests.length, 1);
  assert.ok(env.json.some((m) => m.action === 'mic_state' && m.enabled));
  await env.client.connect(config);
  env.emit('Open');
  receive(env, 'session_attached', { session_id: 'second' });
  receive(env, 'media.configured', { error: 'retry again' });
  assert.equal(configs(env).length, 4);
});

test('missing codec never enables video and video acquisition failure leaves the other route running', async (t) => {
  const env = await setup(t);
  receive(env, 'media.configured', { video: { stream: {} } });
  receive(env, 'session.resumed');
  assert.equal(await env.client.toggleCamera(), false);
  readyVideo(env);
  assert.equal(await env.client.toggleCamera(), true);
  videoStart = async () => { throw new DOMException('denied', 'NotAllowedError'); };
  assert.equal(await env.client.toggleScreen(), false);
  assert.equal(env.client.isCameraActive(), true);
  assert.equal(env.client.isScreenActive(), false);
});

test('video state precedes task-queued encoder packets and shares the microphone clock', async (t) => {
  const env = await setup(t);
  readyVideo(env);
  const order = [];
  globalThis.window.mosspuff.mossSendJson = (msg) => { env.json.push(msg); if (msg.action === 'video.state') order.push(msg.source); };
  globalThis.window.mosspuff.mossSendBinary = () => order.push('packet');
  videoStart = async (v) => { setImmediate(() => v.options.onPacket(new Uint8Array([v.options.source === 'camera' ? 5 : 6]))); };
  await env.client.toggleScreen();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ['screen', 'packet']);
  assert.equal(videos[0].options.getSampleCount16k(), 0n);
  receive(env, 'session.updated');
  await settle();
  env.worklets[0].port.onmessage({ data: new Int16Array(320).buffer });
  assert.equal(videos[0].options.getSampleCount16k(), 320n);
});

test('response.audio.stop sends exactly one stopped receipt and interrupted only updates the transcript', async (t) => {
  const env = await setup(t);
  receive(env, 'response.created', { run_id: 'run-a' });
  receive(env, 'response.audio.started', { run_id: 'run-a' });
  receive(env, 'response.audio.stop', { run_id: 'run-a', turn_id: 'turn-a' });
  receive(env, 'response.interrupted', { run_id: 'run-a', turn_id: 'turn-a', text: 'heard part' });
  assert.deepEqual(env.player.stops, [['run-a', 'turn-a']]);
  assert.deepEqual(env.json.filter((m) => m.action === 'playback.stopped'), [{
    action: 'playback.stopped', run_id: 'run-a', turn_id: 'turn-a', played_audio_ms: 125, reason: 'interrupted',
  }]);
  assert.deepEqual(env.observed.onTranscriptChange.at(-1)[0], {
    userText: '', assistantText: 'heard part', interrupted: true,
  });
});

test('session.paused before session.updated starts one microphone and preserves muted sample timing', async (t) => {
  const env = await setup(t);
  receive(env, 'session.paused');
  receive(env, 'session.updated');
  receive(env, 'session.updated');
  await settle();
  assert.equal(env.client.getState(), 'paused');
  assert.equal(env.micRequests.length, 1);
  env.client.setMicMuted(true);
  assert.deepEqual(env.worklets[0].port.messages.at(-1), { muted: true });
  env.worklets[0].port.onmessage({ data: new Int16Array(320).buffer });
  assert.equal(env.binary.at(-1)[0], 0x00);
  assert.equal(env.binary.at(-1).byteLength, 641);
});

test('AudioWorklet failure falls back to 16k PCM and releases the module URL', async (t) => {
  const env = await setup(t);
  env.setAddModule(async () => { throw new Error('worklet unavailable'); });
  t.mock.method(console, 'warn', () => {});
  receive(env, 'session.updated');
  await settle();
  const processor = env.audioContexts[0].processors[0];
  assert.ok(processor);
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(960).fill(0.5) } });
  assert.equal(env.binary.at(-1).byteLength, 641);
  env.client.setMicMuted(true);
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(960).fill(0.5) } });
  assert.ok(env.binary.at(-1).every((v) => v === 0));
  assert.equal(env.revokedUrls.length, 1);
  await env.client.disconnect();
  assert.equal(processor.onaudioprocess, null);
  assert.equal(processor.disconnectCount, 1);
});

test('disconnect stops both streams, microphone, timers and listeners; dispose closes playback', async (t) => {
  const env = await setup(t);
  readyVideo(env);
  receive(env, 'session.updated');
  await settle();
  await env.client.toggleCamera();
  await env.client.toggleScreen();
  await env.client.disconnect();
  assert.equal(env.client.getState(), 'disconnected');
  assert.equal(env.client.isCameraActive(), false);
  assert.equal(env.client.isScreenActive(), false);
  assert.ok(videos.every((v) => v.stopped > 0));
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.audioContexts[0].closeCount, 1);
  assert.equal(env.worklets[0].port.onmessage, null);
  assert.equal(env.timers.size, 0);
  assert.ok([...env.events.values()].every((set) => set.size === 0));
  env.client.dispose();
  assert.equal(env.player.disposed, true);
});

test('disconnect while microphone permission is pending releases the late stream without enabling it', async (t) => {
  const env = await setup(t);
  const pending = deferred();
  env.setGetUserMedia(() => pending.promise);
  receive(env, 'session.updated');
  await env.client.disconnect();
  const stream = env.makeStream();
  pending.resolve(stream);
  await settle();
  assert.equal(stream.track.stopped, 1);
  assert.equal(env.audioContexts.length, 0);
  assert.equal(env.json.filter((m) => m.action === 'mic_state' && m.enabled).length, 0);
});

test('microphone setup failure releases the acquired stream and permits a clean retry', async (t) => {
  const env = await setup(t);
  env.setContextError(new Error('audio device unavailable'));
  receive(env, 'session.updated');
  await settle();
  assert.equal(env.streams[0].track.stopped, 1);
  env.setContextError(null);
  receive(env, 'session.updated');
  await settle();
  assert.equal(env.micRequests.length, 2);
  assert.ok(env.json.some((m) => m.action === 'mic_state' && m.enabled));
});

test('disconnect during AudioWorklet loading neither creates a fallback nor revives the mic', async (t) => {
  const env = await setup(t);
  const moduleReady = deferred();
  env.setAddModule(() => moduleReady.promise);
  t.mock.method(console, 'warn', () => {});
  receive(env, 'session.updated');
  await settle();
  await env.client.disconnect();
  moduleReady.resolve();
  await settle();
  assert.equal(env.audioContexts[0].closeCount, 1);
  assert.equal(env.audioContexts[0].processors.length, 0);
  assert.equal(env.worklets.length, 0);
  assert.equal(env.json.filter((m) => m.action === 'mic_state' && m.enabled).length, 0);
  assert.equal(env.revokedUrls.length, 1);
});

test('a late microphone request from a disconnected session cannot replace the next session microphone', async (t) => {
  const env = await setup(t);
  const oldPermission = deferred();
  env.setGetUserMedia(() => oldPermission.promise);
  receive(env, 'session.updated');
  await env.client.connect(config);
  env.emit('Open');
  receive(env, 'session_attached', { session_id: 'next' });
  env.setGetUserMedia(async () => env.makeStream());
  receive(env, 'session.updated');
  await settle();
  const current = env.streams[0];
  const stale = env.makeStream();
  oldPermission.resolve(stale);
  await settle();
  assert.equal(stale.track.stopped, 1);
  assert.equal(current.track.stopped, 0);
  await env.client.disconnect();
  assert.equal(current.track.stopped, 1);
  assert.equal(env.audioContexts.length, 1);
});

test('transport close cancels pending microphone setup just like an explicit disconnect', async (t) => {
  const env = await setup(t);
  const permission = deferred();
  env.setGetUserMedia(() => permission.promise);
  receive(env, 'session.updated');
  env.emit('Close', { code: 1006, reason: 'network closed' });
  const stream = env.makeStream();
  permission.resolve(stream);
  await settle();
  assert.equal(stream.track.stopped, 1);
  assert.equal(env.audioContexts.length, 0);
  assert.equal(env.client.getState(), 'disconnected');
});

for (const source of ['Camera', 'Screen']) {
  test(`disconnect frees a pending ${source} request; its late failure cannot stop the new stream`, async (t) => {
    const env = await setup(t);
    readyVideo(env);
    const permission = deferred();
    videoStart = () => permission.promise;
    const first = env.client[`toggle${source}`]();
    await env.client.connect(config);
    env.emit('Open');
    receive(env, 'session_attached', { session_id: 'next-video' });
    readyVideo(env);
    videoStart = async () => {};
    const second = await env.client[`toggle${source}`]();
    // Always settle the old request, including on the unpatched baseline.
    permission.reject(new DOMException('cancelled', 'AbortError'));
    assert.equal(await first, false);
    assert.equal(second, true);
    assert.equal(env.client[`is${source}Active`](), true);
    assert.equal(env.observed.onError.length, 0);
  });
}

test('disconnect during AudioContext resume releases capture and never sends mic_state', async (t) => {
  const env = await setup(t);
  const resumed = deferred();
  env.setResume(() => resumed.promise);
  receive(env, 'session.updated');
  await settle();
  await env.client.disconnect();
  resumed.resolve();
  await settle();
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.audioContexts[0].closeCount, 1);
  assert.equal(env.audioContexts[0].sources.length, 0);
  assert.equal(env.json.filter((m) => m.action === 'mic_state' && m.enabled).length, 0);
});

test('an already queued worklet callback from an old session cannot upload into a new session', async (t) => {
  const env = await setup(t);
  receive(env, 'session.updated');
  await settle();
  const queuedCallback = env.worklets[0].port.onmessage;
  await env.client.connect(config);
  env.emit('Open');
  receive(env, 'session_attached', { session_id: 'next-mic' });
  receive(env, 'session.updated');
  await settle();
  queuedCallback({ data: new Int16Array(320).buffer });
  assert.equal(env.binary.length, 0);
  env.worklets[1].port.onmessage({ data: new Int16Array(320).buffer });
  assert.equal(env.binary.length, 1);
});

test('shared microphone changes preserve OpenAI PCM uploads, direct audio and speech interruption', async (t) => {
  const env = await setup(t, {
    activeProviderId: 'openai-test',
    providers: [{ id: 'openai-test', name: 'OpenAI test', protocol: 'openai-realtime',
      apiKey: 'test-key-not-a-real-credential', baseUrl: 'wss://example.invalid/realtime', model: 'test-model' }],
  });
  await settle();
  assert.equal(env.client.getState(), 'connected');
  assert.equal(env.micRequests.length, 1);
  assert.ok(env.json.some((m) => m.type === 'session.update'));
  env.worklets[0].port.onmessage({ data: new Int16Array(320).buffer });
  const upload = env.json.find((m) => m.type === 'input_audio_buffer.append');
  assert.equal(Buffer.from(upload.audio, 'base64').byteLength, 640);
  assert.equal(env.binary.length, 0);
  assert.equal(env.json.some((m) => m.action === 'mic_state'), false);
  const delta = Buffer.from([0, 1, 0, 2]).toString('base64');
  env.emit('Json', { type: 'response.audio.delta', delta });
  assert.deepEqual(env.player.direct, [{ bytes: Uint8Array.of(0, 1, 0, 2), rate: 24000 }]);
  const stoppedBefore = env.player.stopAllCount;
  env.emit('Json', { type: 'input_audio_buffer.speech_started' });
  assert.equal(env.player.stopAllCount, stoppedBefore + 1);
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [false]);
  assert.equal(env.observed.onInterrupted.length, 1);
  await env.client.disconnect();
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.audioContexts[0].closeCount, 1);
});

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { deferred, settle, installClientEnvironment, callbacks, config, negotiated } = require('./helpers/client.cjs');

// This suite tests the real client's protocol and lifecycle with controlled
// service doubles. videoStreamer/audioPlayer have separate real-service suites.
const players = [];
const videos = [];
let videoStart;
let playerInit;
class PlayerDouble {
  constructor(cb) { this.cb = cb; this.stops = []; this.contexts = []; this.binary = []; this.direct = []; players.push(this); }
  init() { return playerInit(); }
  stopAll() { this.stopAllCount = (this.stopAllCount || 0) + 1; }
  dispose() { this.disposed = true; }
  enqueueContext(meta) { this.contexts.push(meta); }
  enqueuePcmBinary(bytes) { this.binary.push(bytes); }
  enqueueDirectPcm(bytes, rate, meta) { this.direct.push({ bytes, rate, ...(meta ? { meta } : {}) }); }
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
beforeEach(() => { players.length = 0; videos.length = 0; videoStart = async () => {}; playerInit = async () => {}; });

function unconnected(t, clientOptions) {
  const env = installClientEnvironment(t);
  const { handlers, observed } = callbacks();
  const client = new MossLiveClient(handlers, clientOptions);
  t.after(() => {
    try { client.dispose(); } finally { env.restore(); }
  });
  return { ...env, client, observed, player: players[0] };
}

async function setup(t, options = {}) {
  const env = unconnected(t);
  await env.client.connect({ ...config, ...options });
  env.emit('Open');
  if (env.calls.connect.protocol !== 'openai-realtime') {
    env.emit('Json', { action: 'session_attached', data: { session_id: 'session-test' } });
  } else {
    env.emit('Json', { type: 'session.created', session: { id: 'openai-session', type: 'realtime', audio: {} } });
    env.emit('Json', { type: 'session.updated', session: { id: 'openai-session' } });
  }
  return env;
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

const openAIConfig = {
  ...config, activeProviderId: 'openai-audit',
  providers: [{ id: 'openai-audit', name: 'OpenAI', protocol: 'openai-realtime',
    apiKey: 'not-a-real-openai-key', baseUrl: 'wss://example.invalid/openai', model: 'unchanged-user-model' }],
};

test('cancelling during playback initialization prevents a later connection', async (t) => {
  const env = unconnected(t);
  const init = deferred();
  playerInit = () => init.promise;
  const pending = env.client.connect(config);
  await settle();
  await env.client.disconnect();
  init.resolve();
  await pending;
  assert.equal(env.calls.connect, undefined);
  assert.equal(env.client.getState(), 'disconnected');
});

test('a superseded connection cannot override the newer provider or mix its protocol', async (t) => {
  const env = unconnected(t);
  const init = deferred();
  const calls = [];
  window.mosspuff.mossConnect = (options) => calls.push(options);
  playerInit = () => init.promise;
  const first = env.client.connect(config);
  await settle();
  playerInit = async () => {};
  await env.client.connect(openAIConfig);
  init.resolve();
  await first;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'unchanged-user-model');
  assert.equal(calls[0].protocol, 'openai-realtime');
});

test('a provider with an empty key never inherits another provider legacy credential', async (t) => {
  const env = unconnected(t);
  await env.client.connect({ ...openAIConfig, apiKey: 'not-a-real-legacy-moss-key',
    providers: [{ ...openAIConfig.providers[0], apiKey: '' }] });
  assert.equal(env.calls.connect, undefined);
  assert.equal(env.observed.onError.length, 1);
});

test('OpenAI live settings use its protocol and keep MOSS voice IDs out of the payload', async (t) => {
  const env = await setup(t, openAIConfig);
  await settle();
  const offset = env.json.length;
  env.client.updateSessionLive({ ...openAIConfig, voiceId: '6c3152b1-1d4f-4e49-ade3-09f447712fec', personaPrompt: 'custom persona', instructions: 'new instructions' });
  const updates = env.json.slice(offset);
  assert.equal(updates.some((message) => typeof message.action === 'string'), false);
  assert.equal(updates.at(-1).type, 'session.update');
  assert.equal(updates.at(-1).session.instructions, 'custom persona\nnew instructions');
  assert.equal(JSON.stringify(updates).includes('6c3152b1'), false);
});

test('OpenAI fallback converts 20 ms capture to 480 samples at 24 kHz', async (t) => {
  const env = unconnected(t);
  env.setAddModule(async () => { throw new Error('exercise fallback'); });
  t.mock.method(console, 'warn', () => {});
  await env.client.connect(openAIConfig);
  env.emit('Open');
  env.emit('Json', { type: 'session.created', session: { type: 'realtime', audio: {} } });
  env.emit('Json', { type: 'session.updated', session: {} });
  await settle();
  env.audioContexts[0].processors[0].onaudioprocess({
    inputBuffer: { getChannelData: () => new Float32Array(960).fill(0.25) },
  });
  const upload = env.json.find((message) => message.type === 'input_audio_buffer.append');
  assert.equal(Buffer.from(upload.audio, 'base64').byteLength, 960);
});

test('older MOSS interruption and transcript events cannot overwrite the current reply', async (t) => {
  const env = await setup(t);
  receive(env, 'response.created', { run_id: 'new', turn_id: 'new-turn' });
  receive(env, 'response.audio.started', { run_id: 'new', turn_id: 'new-turn' });
  receive(env, 'output.transcript.updated', { run_id: 'new', turn_id: 'new-turn', text: 'new reply' });
  receive(env, 'response.audio.stop', { run_id: 'old', turn_id: 'old-turn' });
  receive(env, 'response.interrupted', { run_id: 'old', turn_id: 'old-turn', text: 'old reply' });
  receive(env, 'output.transcript.done', { run_id: 'old', turn_id: 'old-turn', text: 'old complete' });
  assert.equal(env.observed.onTranscriptChange.at(-1)[0].assistantText, 'new reply');
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [true]);
  assert.deepEqual(env.player.stops, [['old', 'old-turn']]);
});

test('callbacks already queued for an old connection cannot mutate the replacement', async (t) => {
  const env = await setup(t);
  const staleClose = [...env.events.get('Close')][0];
  const staleJson = [...env.events.get('Json')][0];
  await env.client.connect(config);
  env.emit('Open');
  receive(env, 'session_attached', { session_id: 'new-session' });
  receive(env, 'session.updated');
  await settle();
  staleClose({ code: 1006, reason: 'old connection' });
  staleJson({ action: 'session.paused', data: {} });
  assert.equal(env.client.getState(), 'connected');
  assert.equal(env.streams[0].track.stopped, 0);
});

for (const source of ['Camera', 'Screen']) {
  test(`a second ${source} toggle cancels pending permission and publishes reliable media state`, async (t) => {
    const env = await setup(t);
    readyVideo(env);
    const permission = deferred();
    videoStart = () => permission.promise;
    const first = env.client[`toggle${source}`]();
    assert.equal(await env.client[`toggle${source}`](), false);
    permission.resolve();
    assert.equal(await first, false);
    assert.equal(env.client[`is${source}Active`](), false);
    assert.deepEqual(env.observed.onMediaStateChange, [[source.toLowerCase(), 'starting'], [source.toLowerCase(), 'off']]);
  });
}

test('session readiness has a bounded timeout that stops media and releases listeners', async (t) => {
  const env = unconnected(t, { sessionReadyTimeoutMs: 1000 });
  await env.client.connect(config);
  env.emit('Open');
  env.advance(1000);
  await settle();
  assert.equal(env.client.getState(), 'error');
  assert.equal(env.calls.disconnect, 1);
  assert.equal(env.timers.size, 0);
  assert.ok([...env.events.values()].every((set) => set.size === 0));
  assert.match(env.observed.onError.at(-1)[0], /超时/);
});

test('accepted session configuration clears the readiness timer', async (t) => {
  const env = unconnected(t, { sessionReadyTimeoutMs: 1000 });
  await env.client.connect(config);
  env.emit('Open');
  receive(env, 'session_attached', { session_id: 'ready' });
  receive(env, 'session.updated');
  await settle();
  env.advance(1000);
  assert.equal(env.client.getState(), 'connected');
  assert.equal(env.observed.onError.length, 0);
});

test('OpenAI waits for its configuration acknowledgment before enabling microphone', async (t) => {
  const env = unconnected(t);
  await env.client.connect(openAIConfig);
  env.emit('Open');
  await settle();
  assert.equal(env.micRequests.length, 0);
  env.emit('Json', { type: 'session.created', session: { id: 'ga-session', type: 'realtime', audio: {} } });
  assert.equal(env.client.getSessionId(), 'ga-session');
  const update = env.json.find((message) => message.type === 'session.update');
  assert.deepEqual(update.session.output_modalities, ['audio']);
  assert.deepEqual(update.session.audio.input.format, { type: 'audio/pcm', rate: 24000 });
  env.emit('Json', { type: 'session.updated', session: { id: 'ga-session' } });
  await settle();
  assert.equal(env.micRequests.length, 1);
  assert.equal(env.client.getState(), 'connected');
});

test('legacy OpenAI-compatible session schemas keep beta configuration and audio events', async (t) => {
  const env = unconnected(t);
  await env.client.connect(openAIConfig);
  env.emit('Open');
  env.emit('Json', { type: 'session.created', session: { id: 'legacy', modalities: ['text', 'audio'], input_audio_format: 'pcm16' } });
  const update = env.json.find((message) => message.type === 'session.update');
  assert.equal(update.session.input_audio_format, 'pcm16');
  assert.deepEqual(update.session.modalities, ['text', 'audio']);
  assert.equal(update.session.audio, undefined);
  env.emit('Json', { type: 'session.updated', session: { id: 'legacy' } });
  await settle();
  env.emit('Json', { type: 'response.audio.delta', delta: Buffer.from([0, 1]).toString('base64') });
  assert.equal(env.player.direct[0].rate, 24000);
});

function runWorklet(source, options) {
  const vm = require('node:vm');
  const frames = [];
  let Processor;
  vm.runInNewContext(source, {
    sampleRate: 48000,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage: (buffer) => frames.push(buffer), onmessage: null }; } },
    registerProcessor: (_name, processor) => { Processor = processor; },
  });
  const processor = new Processor(options);
  processor.process([[new Float32Array(960).fill(0.25)]]);
  processor.port.onmessage({ data: { muted: true } });
  processor.process([[new Float32Array(960).fill(0.25)]]);
  return frames;
}

for (const [protocol, options, bytesPerFrame] of [['MOSS', config, 640], ['OpenAI', openAIConfig, 960]]) {
  test(`${protocol} executes the actual worklet source with its negotiated sample rate and mute`, async (t) => {
    const env = await setup(t, options);
    if (protocol === 'MOSS') receive(env, 'session.updated');
    await settle();
    const source = await env.moduleBlobs[0].blob.text();
    const frames = runWorklet(source, env.worklets[0].options);
    assert.deepEqual(frames.map((buffer) => buffer.byteLength), [bytesPerFrame, bytesPerFrame]);
    assert.ok(new Int16Array(frames[0]).every((sample) => sample > 0));
    assert.ok(new Int16Array(frames[1]).every((sample) => sample === 0));
  });
}

test('the shared worklet converter remains self-contained after browser bundling/minification', () => {
  const esbuild = require(require.resolve('esbuild', { paths: [require.resolve('vite')] }));
  const built = esbuild.buildSync({
    entryPoints: ['src/infrastructure/realtime/pcmCapture.ts'], bundle: true, write: false,
    format: 'cjs', platform: 'browser', target: 'chrome130', minify: true,
  });
  const module = { exports: {} };
  require('node:vm').runInNewContext(built.outputFiles[0].text, { module, exports: module.exports });
  const frames = runWorklet(module.exports.createMicrophoneWorkletSource(), { processorOptions: { sampleRate: 24000 } });
  assert.deepEqual(frames.map((buffer) => buffer.byteLength), [960, 960]);
});

test('GA audio and transcript events work and interrupted response tails are ignored', async (t) => {
  const env = await setup(t, openAIConfig);
  env.emit('Json', { type: 'response.created', response: { id: 'first' } });
  env.emit('Json', { type: 'response.output_audio_transcript.delta', response_id: 'first', delta: 'first words' });
  const delta = Buffer.from([0, 1, 0, 2]).toString('base64');
  env.emit('Json', { type: 'response.output_audio.delta', response_id: 'first', delta });
  assert.equal(env.player.direct.length, 1);
  assert.equal(env.observed.onTranscriptChange.at(-1)[0].assistantText, 'first words');
  env.emit('Json', { type: 'input_audio_buffer.speech_started' });
  env.emit('Json', { type: 'response.created', response: { id: 'second' } });
  env.emit('Json', { type: 'response.output_audio.delta', response_id: 'first', delta });
  env.emit('Json', { type: 'response.output_audio_transcript.delta', response_id: 'first', delta: 'stale' });
  assert.equal(env.player.direct.length, 1);
  assert.equal(env.observed.onTranscriptChange.at(-1)[0].assistantText, '');
  env.emit('Json', { type: 'response.output_audio.delta', response_id: 'second', delta });
  assert.equal(env.player.direct.length, 2);
});

test('MOSS session rejection ends the pending connection, while later update errors keep an established session', async (t) => {
  const env = await setup(t);
  receive(env, 'session.updated', { error: 'invalid session' });
  assert.equal(env.client.getState(), 'error');
  assert.equal(env.timers.size, 0);
  assert.equal(env.micRequests.length, 0);
  await env.client.connect(config);
  env.emit('Open');
  receive(env, 'session_attached', { session_id: 'retry' });
  receive(env, 'session.updated');
  await settle();
  receive(env, 'session.updated', { error: 'invalid live update' });
  assert.equal(env.client.getState(), 'connected');
  assert.equal(env.streams[0].track.stopped, 0);
});

test('OpenAI speaking ends after local playback completes, without MOSS receipts', async (t) => {
  const env = await setup(t, openAIConfig);
  env.emit('Json', { type: 'response.created', response: { id: 'run-playing' } });
  env.emit('Json', { type: 'response.output_audio.delta', response_id: 'run-playing', item_id: 'item-1', delta: Buffer.from([0, 1]).toString('base64') });
  env.emit('Json', { type: 'response.output_audio.done', response_id: 'run-playing', item_id: 'item-1' });
  env.emit('Json', { type: 'response.done', response: { id: 'run-playing' } });
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [true]);
  assert.deepEqual(env.player.done, ['run-playing', 'item-1']);
  const meta = env.player.direct[0].meta;
  env.player.cb.onChunkCompleted(meta);
  env.player.cb.onResponseCompleted('run-playing', 'item-1');
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [false]);
  assert.equal(env.json.some((message) => message.action?.startsWith('playback.')), false);
});

test('OpenAI interruption truncates the server item to completed chunks plus the locally played part', async (t) => {
  const env = await setup(t, openAIConfig);
  env.emit('Json', { type: 'response.created', response: { id: 'run-truncate' } });
  const delta = Buffer.alloc(24000 * 2).toString('base64');
  for (let i = 0; i < 2; i += 1) env.emit('Json', {
    type: 'response.output_audio.delta', response_id: 'run-truncate', item_id: 'item-truncate', content_index: 0, delta,
  });
  env.emit('Json', { type: 'response.done', response: { id: 'run-truncate' } });
  env.player.cb.onChunkCompleted(env.player.direct[0].meta);
  env.emit('Json', { type: 'input_audio_buffer.speech_started' });
  assert.deepEqual(env.player.stops, [['run-truncate', 'item-truncate']]);
  assert.deepEqual(env.json.filter((message) => message.type === 'conversation.item.truncate'), [{
    type: 'conversation.item.truncate', item_id: 'item-truncate', content_index: 0, audio_end_ms: 1125,
  }]);
  assert.equal(env.json.some((message) => message.action?.startsWith('playback.')), false);
});

test('OpenAI interruption truncates unplayed queued audio at zero and never truncates a fully played response', async (t) => {
  const env = await setup(t, openAIConfig);
  env.player.stopResponse = (run, item) => env.player.cb.onPlaybackStopped(run, item, 0);
  const delta = Buffer.alloc(4800).toString('base64');
  env.emit('Json', { type: 'response.created', response: { id: 'queued' } });
  env.emit('Json', { type: 'response.output_audio.delta', response_id: 'queued', item_id: 'queued-item', delta });
  env.emit('Json', { type: 'input_audio_buffer.speech_started' });
  assert.deepEqual(env.json.filter((message) => message.type === 'conversation.item.truncate'), [{
    type: 'conversation.item.truncate', item_id: 'queued-item', content_index: 0, audio_end_ms: 0,
  }]);
  env.emit('Json', { type: 'response.created', response: { id: 'finished' } });
  env.emit('Json', { type: 'response.output_audio.delta', response_id: 'finished', item_id: 'finished-item', delta });
  env.emit('Json', { type: 'response.done', response: { id: 'finished' } });
  env.player.cb.onChunkCompleted(env.player.direct[1].meta);
  env.player.cb.onResponseCompleted('finished', 'finished-item');
  env.emit('Json', { type: 'input_audio_buffer.speech_started' });
  assert.equal(env.json.filter((message) => message.type === 'conversation.item.truncate').length, 1);
});

test('MOSS tool configuration preserves the existing model expression choices', async (t) => {
  const env = await setup(t);
  const session = env.json.find((message) => message.action === 'session.update').session;
  assert.deepEqual(session.tools[0].parameters.properties.expression.enum, [
    'idle', 'wonder', 'beam', 'giggle', 'blink_wink', 'adore', 'blush', 'sparkle', 'smirk',
    'sulk', 'down', 'sob', 'grumpy', 'blank', 'peek_side', 'startled', 'dizzy', 'idea', 'doze', 'tease', 'done_ok',
  ]);
});

test('MOSS interruption terminal event stops remaining audio even when the earlier stop event is absent', async (t) => {
  const env = await setup(t);
  receive(env, 'response.audio.started', { run_id: 'active', turn_id: 'turn-active' });
  receive(env, 'response.interrupted', { run_id: 'active', turn_id: 'turn-active', text: 'heard part', reason: 'playback_failed' });
  assert.deepEqual(env.player.stops, [['active', 'turn-active']]);
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [false]);
});

test('MOSS stopped response cannot re-enter the speaking state from late audio-start events', async (t) => {
  const env = await setup(t);
  receive(env, 'response.audio.started', { run_id: 'old', turn_id: 'turn-old' });
  receive(env, 'response.audio.stop', { run_id: 'old', turn_id: 'turn-old' });
  receive(env, 'response.audio.started', { run_id: 'old', turn_id: 'turn-old' });
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [false]);
  receive(env, 'response.audio.started', { run_id: 'new', turn_id: 'turn-new' });
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [true]);
});

test('MOSS fast interruption cancels and stops on speech-start once, without stopping microphone or either video route', async (t) => {
  const env = await setup(t, { interruptOnSpeech: true });
  readyVideo(env);
  receive(env, 'session.updated');
  await settle();
  await env.client.toggleCamera();
  await env.client.toggleScreen();
  receive(env, 'response.audio.started', { run_id: 'speaking', turn_id: 'speaking-turn' });
  receive(env, 'input.speech.started');
  receive(env, 'input.speech.started');
  receive(env, 'response.audio.stop', { run_id: 'speaking', turn_id: 'speaking-turn' });
  receive(env, 'response.interrupted', { run_id: 'speaking', turn_id: 'speaking-turn', text: 'heard' });
  assert.deepEqual(env.json.filter((message) => message.action === 'response.cancel'), [{ action: 'response.cancel', run_id: 'speaking' }]);
  assert.deepEqual(env.player.stops, [['speaking', 'speaking-turn']]);
  assert.equal(env.json.filter((message) => message.action === 'playback.stopped').length, 1);
  assert.deepEqual(env.observed.onAssistantSpeakingChange.at(-1), [false]);
  assert.equal(env.client.isCameraActive(), true);
  assert.equal(env.client.isScreenActive(), true);
  assert.equal(env.streams[0].track.stopped, 0);
  const sentBefore = env.binary.length;
  env.worklets[0].port.onmessage({ data: new Int16Array(320).buffer });
  for (const video of videos) video.options.onPacket(new Uint8Array([video.options.source === 'camera' ? 5 : 6]));
  assert.deepEqual(env.binary.slice(sentBefore).map((packet) => packet[0]), [0, 5, 6]);
});

test('disabling fast interruption retains MOSS semantic interruption and still tracks user speech', async (t) => {
  const env = await setup(t, { interruptOnSpeech: false });
  receive(env, 'response.audio.started', { run_id: 'semantic', turn_id: 'semantic-turn' });
  receive(env, 'input.speech.started');
  assert.equal(env.player.stops.length, 0);
  assert.equal(env.json.some((message) => message.action === 'response.cancel'), false);
  assert.deepEqual(env.observed.onUserSpeechChange.at(-1), [true]);
  receive(env, 'response.audio.stop', { run_id: 'semantic', turn_id: 'semantic-turn' });
  assert.deepEqual(env.player.stops, [['semantic', 'semantic-turn']]);
});

test('speech-start with no active reply does not send cancel or invent an interruption', async (t) => {
  const env = await setup(t, { interruptOnSpeech: true });
  receive(env, 'input.speech.started');
  assert.equal(env.player.stops.length, 0);
  assert.equal(env.json.some((message) => message.action === 'response.cancel'), false);
  assert.equal(env.observed.onInterrupted.length, 0);
  assert.deepEqual(env.observed.onUserSpeechChange.at(-1), [true]);
});

test('fast interruption also stops an older local playback tail after a new response is created', async (t) => {
  const env = await setup(t, { interruptOnSpeech: true });
  receive(env, 'response.audio.started', { run_id: 'old-tail', turn_id: 'old-turn' });
  receive(env, 'response.created', { run_id: 'new-thinking', turn_id: 'new-turn' });
  receive(env, 'input.speech.started');
  assert.deepEqual(env.player.stops, [['old-tail', 'old-turn'], ['new-thinking', 'new-turn']]);
  assert.deepEqual(env.json.filter((message) => message.action === 'response.cancel').map((message) => message.run_id), ['old-tail', 'new-thinking']);
});

test('a response ended before audio is not canceled again by the next speech-start', async (t) => {
  const env = await setup(t, { interruptOnSpeech: true });
  receive(env, 'response.created', { run_id: 'never-spoke', turn_id: 'short-turn' });
  receive(env, 'response.ended', { run_id: 'never-spoke', turn_id: 'short-turn', status: 'aborted' });
  receive(env, 'input.speech.started');
  assert.equal(env.json.some((message) => message.action === 'response.cancel'), false);
  assert.equal(env.observed.onInterrupted.length, 0);
});

for (const [protocol, initial] of [['MOSS', config], ['OpenAI', openAIConfig]]) {
  test(`${protocol} sends live configuration only when its wire-relevant values change`, async (t) => {
    const env = await setup(t, initial);
    if (protocol === 'MOSS') receive(env, 'session.updated');
    await settle();
    env.json.length = 0;
    const localOnly = { ...initial, themeId: 'changed-theme', petScale: 1.1, interruptOnSpeech: false };
    env.client.updateSessionLive(localOnly);
    assert.deepEqual(env.json, [], 'visual preferences and the local interruption policy need no server reconfiguration');
    const changed = { ...localOnly, instructions: 'a meaningful new instruction' };
    env.client.updateSessionLive(changed);
    env.client.updateSessionLive(changed);
    assert.equal(env.json.length, 1, 'the changed session is sent once');
    assert.ok(env.json[0].action === 'session.update' || env.json[0].type === 'session.update');
    env.json.length = 0;
    env.client.updateSessionLive({ ...changed, voiceId: 'moss-only-voice' });
    assert.deepEqual(env.json, protocol === 'MOSS' ? [{ action: 'change_voice', voice_name: 'moss-only-voice' }] : []);
  });

  test(`${protocol} reconnect always configures a fresh session even when preferences are unchanged`, async (t) => {
    const env = await setup(t, initial);
    if (protocol === 'MOSS') receive(env, 'session.updated');
    await settle();
    env.json.length = 0;
    await env.client.connect(initial);
    env.emit('Open');
    if (protocol === 'MOSS') receive(env, 'session_attached', { session_id: 'reconnected' });
    else env.emit('Json', { type: 'session.created', session: { id: 'reconnected', type: 'realtime', audio: {} } });
    const updates = env.json.filter((message) => message.action === 'session.update' || message.type === 'session.update');
    assert.equal(updates.length, 1);
    if (protocol === 'MOSS') assert.equal(updates[0].session.tools[0].name, 'set_expression');
    else assert.deepEqual(updates[0].session.audio.input.format, { type: 'audio/pcm', rate: 24000 });
  });

  test(`${protocol} applies edits made while the initial configuration acknowledgment is pending`, async (t) => {
    const env = unconnected(t);
    await env.client.connect(initial);
    env.emit('Open');
    if (protocol === 'MOSS') receive(env, 'session_attached', { session_id: 'pending' });
    else env.emit('Json', { type: 'session.created', session: { id: 'pending', type: 'realtime', audio: {} } });
    env.client.updateSessionLive({ ...initial, instructions: 'edited during handshake' });
    const acknowledge = () => protocol === 'MOSS' ? receive(env, 'session.updated')
      : env.emit('Json', { type: 'session.updated', session: { id: 'pending' } });
    acknowledge();
    acknowledge();
    const updates = env.json.filter((message) => message.action === 'session.update' || message.type === 'session.update');
    assert.equal(updates.length, 2, 'send initial setup and the pending edit exactly once each');
    assert.ok(updates[1].session.instructions.endsWith('edited during handshake'));
  });
}

function memoryConfig() {
  const cfg = require('../shared/config.ts').createDefaultConfig(config.apiKey);
  const provider = cfg.providers[0];
  provider.mossMemory = { enabled: true, userId: crypto.randomUUID(), baseUrl: provider.baseUrl };
  return cfg;
}

test('MOSS pairs a stable user with user-scoped attach until the next connection opts out', async (t) => {
  const env = unconnected(t);
  const cfg = memoryConfig();
  const memory = cfg.providers[0].mossMemory;
  for (const id of ['first', 'second']) {
    await env.client.connect(cfg);
    assert.equal(env.calls.connect.user, memory.userId);
    env.client.updateSessionLive(config); // A settings edit during the handshake must not split the pair.
    env.emit('Open');
    assert.deepEqual(env.json.at(-1), { action: 'attach_session', session_id: null, memory_scope: 'user' });
    receive(env, 'session_attached', { session_id: id, memory_scope: 'user' });
    receive(env, 'session.updated');
    await settle();
    assert.match(env.observed.onConnectionChange.at(-1)[1], /长期记忆已启用/);
    assert.ok(env.json.filter(m => m.action === 'session.update').every(m => !JSON.stringify(m).includes(memory.userId)));
    await env.client.disconnect();
  }
  memory.enabled = false;
  await env.client.connect(cfg);
  env.client.updateSessionLive(memoryConfig());
  env.emit('Open');
  assert.equal(Object.hasOwn(env.calls.connect, 'user'), false);
  assert.deepEqual(env.json.at(-1), { action: 'attach_session', session_id: null });
  receive(env, 'session_attached', { session_id: 'third', memory_scope: 'session' });
  receive(env, 'session.updated');
  assert.doesNotMatch(env.observed.onConnectionChange.at(-1)[1], /长期记忆/);
});

test('missing or downgraded memory scope keeps voice available without claiming recall', async (t) => {
  const env = unconnected(t);
  for (const scope of [undefined, 'session']) {
    await env.client.connect(memoryConfig());
    env.emit('Open');
    receive(env, 'session_attached', { session_id: 'fallback', memory_scope: scope });
    receive(env, 'session.paused');
    receive(env, 'session.updated');
    await settle();
    assert.match(env.observed.onConnectionChange.at(-1)[1], /未确认长期记忆/);
    receive(env, 'session.resumed');
    assert.equal(env.client.getState(), 'connected');
    assert.match(env.observed.onConnectionChange.at(-1)[1], /未确认长期记忆/);
    await env.client.disconnect();
  }
  assert.equal(env.micRequests.length, 2);
});

test('rejected memory configuration stops the attempt before opening the microphone', async (t) => {
  const env = unconnected(t);
  await env.client.connect(memoryConfig());
  env.emit('Open');
  receive(env, 'error', { error: { code: 'invalid_memory_scope', message: 'unsupported' } });
  assert.equal(env.client.getState(), 'error');
  assert.match(env.observed.onError.at(-1)[0], /关闭长期记忆/);
  assert.equal(env.micRequests.length, 0);
});

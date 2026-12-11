const assert = require('node:assert/strict');
const { test } = require('node:test');
const { RealtimeAudioPlayer } = require('../src/services/audioPlayer.ts');

// Deterministic Web Audio fakes exercise the production queue and callbacks.
// These tests do not make claims about speakers, real devices or server timing.
function installAudioEnvironment(t) {
  const saved = new Map(['AudioContext', 'window'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const contexts = [];
  const frames = new Map();
  let frameId = 0;

  class AudioContextFake {
    constructor(options) {
      this.options = options;
      this.currentTime = 0;
      this.state = 'suspended';
      this.destination = {};
      this.sources = [];
      this.resumeCalls = 0;
      this.closeCalls = 0;
      contexts.push(this);
    }

    async resume() { this.resumeCalls++; this.state = 'running'; }
    async close() { this.closeCalls++; this.state = 'closed'; }

    createAnalyser() {
      return this.analyser = {
        fftSize: 0,
        smoothingTimeConstant: 0,
        disconnectCalls: 0,
        connect(destination) { this.destination = destination; },
        disconnect() { this.disconnectCalls++; },
        getByteTimeDomainData(buffer) { buffer.fill(128); },
      };
    }

    createBuffer(channels, length, sampleRate) {
      return {
        channels, length, sampleRate,
        copyToChannel(data, channel) { this.data = Array.from(data); this.channel = channel; },
      };
    }

    createBufferSource() {
      const source = {
        buffer: null,
        onended: null,
        stopCalls: 0,
        disconnectCalls: 0,
        connect(destination) { this.destination = destination; },
        disconnect() { this.disconnectCalls++; },
        start(at) { this.startedAt = at; },
        stop() { this.stopCalls++; },
        finish() { this.onended?.(); },
      };
      this.sources.push(source);
      return source;
    }
  }

  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: AudioContextFake });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
  } });
  t.after(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { contexts, frames };
}

async function setup(t) {
  const env = installAudioEnvironment(t);
  const events = [];
  const player = new RealtimeAudioPlayer({
    onChunkCompleted: (meta) => events.push(['chunk', meta]),
    onResponseCompleted: (run, turn) => events.push(['done', run, turn]),
    onPlaybackStopped: (run, turn, ms) => events.push(['stopped', run, turn, ms]),
    onAudioLevel: (level) => events.push(['level', level]),
  });
  await player.init();
  return { ...env, player, events, ctx: env.contexts[0] };
}

const meta = (chunk, run = 'run-1', turn = 'turn-1') => ({ run_id: run, turn_id: turn, chunk_id: chunk });
const pcm = (seconds = 1, rate = 48000) => new Uint8Array(Math.round(seconds * rate) * 2);
const receipts = (events) => events.filter(([kind]) => kind !== 'level');

test('initializes one 48 kHz playback context and one meter across repeated init calls', async (t) => {
  const { player, contexts, ctx, frames } = await setup(t);
  await player.init();
  assert.equal(contexts.length, 1);
  assert.deepEqual(ctx.options, { sampleRate: 48000 });
  assert.equal(ctx.resumeCalls, 1);
  assert.equal(frames.size, 1);
  player.dispose();
});

test('decodes little-endian PCM using the supplied byte offset and waits for actual playback completion', async (t) => {
  const { player, ctx, events } = await setup(t);
  const bytes = new Uint8Array([99, 99, 0, 128, 0, 0, 255, 127, 99, 99]);
  const chunk = meta('chunk-1');
  player.enqueueContext(chunk);
  player.enqueuePcmBinary(bytes.subarray(2, 8));
  const source = ctx.sources[0];
  assert.deepEqual(source.buffer.data, [-1, 0, 32767 / 32768]);
  assert.equal(source.buffer.sampleRate, 48000);
  assert.equal(source.startedAt, 0.015);
  assert.deepEqual(receipts(events), []);
  source.finish();
  source.finish();
  assert.deepEqual(receipts(events), [['chunk', chunk]]);
  player.dispose();
});

test('response completion waits for both scheduled audio and the pending context/PCM pair', async (t) => {
  const { player, ctx, events } = await setup(t);
  const first = meta('first');
  const second = meta('second');
  player.enqueueContext(first);
  player.enqueueContext(second);
  player.enqueuePcmBinary(pcm());
  player.markAudioDone('run-1', 'turn-1');
  ctx.sources[0].finish();
  assert.deepEqual(receipts(events), [['chunk', first]]);
  player.enqueuePcmBinary(pcm());
  assert.equal(ctx.sources[1].startedAt, 1.015);
  ctx.sources[1].finish();
  assert.deepEqual(receipts(events), [['chunk', first], ['chunk', second], ['done', 'run-1', 'turn-1']]);
  player.dispose();
});

test('empty PCM acknowledges its context and can finish a response without creating a source', async (t) => {
  const { player, ctx, events } = await setup(t);
  const chunk = meta('empty');
  player.enqueueContext(chunk);
  player.markAudioDone('run-1', 'turn-1');
  player.enqueuePcmBinary(new Uint8Array());
  assert.equal(ctx.sources.length, 0);
  assert.deepEqual(receipts(events), [['chunk', chunk], ['done', 'run-1', 'turn-1']]);
  player.dispose();
});

test('interruption stops current and queued chunks of its response, preserves another response and suppresses late completion', async (t) => {
  const { player, ctx, events } = await setup(t);
  for (const chunk of [meta('current'), meta('queued'), meta('other', 'run-2')]) {
    player.enqueueContext(chunk);
    player.enqueuePcmBinary(pcm());
  }
  player.markAudioDone('run-1', 'turn-1');
  const lateHandlers = ctx.sources.slice(0, 2).map((source) => source.onended);
  ctx.currentTime = 0.265;
  player.stopResponse('run-1', 'turn-1');
  assert.deepEqual(ctx.sources.map((source) => source.stopCalls), [1, 1, 0]);
  for (const callback of lateHandlers) callback();
  assert.deepEqual(receipts(events), [['stopped', 'run-1', 'turn-1', 250]]);
  player.markAudioDone('run-2', 'turn-1');
  ctx.sources[2].finish();
  assert.deepEqual(receipts(events).slice(1), [['chunk', meta('other', 'run-2')], ['done', 'run-2', 'turn-1']]);
  player.dispose();
});

test('interruption discards an unpaired context without reporting it played', async (t) => {
  const { player, ctx, events } = await setup(t);
  player.enqueueContext(meta('pending'));
  player.markAudioDone('run-1', 'turn-1');
  player.stopResponse('run-1', 'turn-1');
  player.enqueuePcmBinary(pcm());
  assert.equal(ctx.sources.length, 0);
  assert.deepEqual(receipts(events), [['stopped', 'run-1', 'turn-1', 0]]);
  player.dispose();
});

test('a stopped response cannot resume from a late context and PCM pair, while the next reply still plays', async (t) => {
  const { player, ctx, events } = await setup(t);
  player.enqueueContext(meta('playing'));
  player.enqueuePcmBinary(pcm());
  ctx.currentTime = 0.2;
  player.stopResponse('run-1', 'turn-1');
  player.enqueueContext(meta('late-after-stop'));
  player.enqueuePcmBinary(pcm());
  player.markAudioDone('run-1', 'turn-1');
  player.enqueueContext(meta('new-reply', 'run-2', 'turn-2'));
  player.enqueuePcmBinary(pcm());
  assert.equal(ctx.sources.length, 2, 'late canceled audio must not allocate or schedule another source');
  assert.ok(Math.abs(ctx.sources[1].startedAt - 0.215) < 1e-12);
  assert.deepEqual(receipts(events), [['stopped', 'run-1', 'turn-1', 185]]);
  player.dispose();
});

test('stopping the same response twice preserves one accurate stopped receipt', async (t) => {
  const { player, ctx, events } = await setup(t);
  player.enqueueContext(meta('playing'));
  player.enqueuePcmBinary(pcm());
  ctx.currentTime = 0.2;
  player.stopResponse('run-1', 'turn-1');
  player.stopResponse('run-1', 'turn-1');
  assert.deepEqual(receipts(events), [['stopped', 'run-1', 'turn-1', 185]]);
  assert.equal(ctx.sources[0].stopCalls, 1);
  player.dispose();
});

test('a fully elapsed chunk is acknowledged before playback.stopped even if its ended event is delayed', async (t) => {
  const { player, ctx, events } = await setup(t);
  const chunk = meta('finished');
  player.enqueueContext(chunk);
  player.enqueuePcmBinary(pcm());
  const lateHandler = ctx.sources[0].onended;
  ctx.currentTime = 1.5;
  player.stopResponse('run-1', 'turn-1');
  lateHandler();
  assert.deepEqual(receipts(events), [['chunk', chunk], ['stopped', 'run-1', 'turn-1', 0]]);
  player.dispose();
});

test('cancelling the queue tail does not leave its removed duration in the next response schedule', async (t) => {
  const { player, ctx } = await setup(t);
  player.enqueueContext(meta('kept'));
  player.enqueuePcmBinary(pcm());
  player.enqueueContext(meta('cancelled', 'run-2'));
  player.enqueuePcmBinary(pcm());
  ctx.currentTime = 0.25;
  player.stopResponse('run-2', 'turn-1');
  player.enqueueContext(meta('next', 'run-3'));
  player.enqueuePcmBinary(pcm());
  assert.equal(ctx.sources[2].startedAt, 1.015, 'new audio should follow the surviving chunk, without the cancelled one-second gap');
  player.dispose();
});

test('stopAll clears audio, pending context and done markers, then restarts scheduling at the current clock', async (t) => {
  const { player, ctx, events } = await setup(t);
  player.enqueueContext(meta('playing'));
  player.enqueuePcmBinary(pcm());
  player.enqueueContext(meta('pending'));
  player.markAudioDone('run-1', 'turn-1');
  const lateHandler = ctx.sources[0].onended;
  ctx.currentTime = 0.2;
  player.stopAll();
  lateHandler();
  player.enqueuePcmBinary(pcm());
  assert.equal(ctx.sources.length, 1);
  assert.equal(ctx.sources[0].stopCalls, 1);
  assert.deepEqual(receipts(events), []);
  assert.deepEqual(events.at(-1), ['level', 0]);
  player.enqueueContext(meta('new', 'run-2'));
  player.enqueuePcmBinary(pcm());
  assert.ok(Math.abs(ctx.sources[1].startedAt - 0.215) < 1e-12);
  player.dispose();
});

test('normal completion explicitly disconnects a finished audio source exactly once', async (t) => {
  const { player, ctx } = await setup(t);
  player.enqueueContext(meta('complete'));
  player.enqueuePcmBinary(pcm());
  ctx.sources[0].finish();
  ctx.sources[0].finish();
  assert.equal(ctx.sources[0].disconnectCalls, 1);
  assert.equal(ctx.sources[0].onended, null);
  player.dispose();
});

test('stopResponse disconnects both stopped and already elapsed sources', async (t) => {
  const { player, ctx } = await setup(t);
  for (const chunk of [meta('elapsed'), meta('active'), meta('future')]) {
    player.enqueueContext(chunk);
    player.enqueuePcmBinary(pcm());
  }
  ctx.currentTime = 1.2;
  player.stopResponse('run-1', 'turn-1');
  assert.deepEqual(ctx.sources.map((source) => source.disconnectCalls), [1, 1, 1]);
  player.dispose();
});

test('dispose releases queued sources, analyser, metering and AudioContext and is idempotent', async (t) => {
  const { player, ctx, frames, events } = await setup(t);
  player.enqueueContext(meta('dispose'));
  player.enqueuePcmBinary(pcm());
  const lateHandler = ctx.sources[0].onended;
  player.dispose();
  player.dispose();
  lateHandler();
  assert.equal(ctx.sources[0].stopCalls, 1);
  assert.equal(ctx.sources[0].disconnectCalls, 1);
  assert.equal(ctx.analyser.disconnectCalls, 1);
  assert.equal(ctx.closeCalls, 1);
  assert.equal(frames.size, 0);
  assert.deepEqual(receipts(events), []);
});

test('direct 24 kHz audio keeps its sample rate and does not emit MOSS playback receipts', async (t) => {
  const { player, ctx, events } = await setup(t);
  player.enqueueDirectPcm(pcm(1, 24000));
  assert.equal(ctx.sources[0].buffer.sampleRate, 24000);
  assert.equal(ctx.sources[0].buffer.length, 24000);
  ctx.sources[0].finish();
  player.enqueueDirectPcm(pcm(1, 24000));
  player.stopAll();
  assert.deepEqual(receipts(events), []);
  player.dispose();
});

test('direct PCM metadata reports completed chunks and the interrupted current part without changing playback rate', async (t) => {
  const { player, ctx, events } = await setup(t);
  const first = { ...meta('direct-1', 'openai-run', 'openai-item'), duration_ms: 1000 };
  const second = { ...meta('direct-2', 'openai-run', 'openai-item'), duration_ms: 1000 };
  player.enqueueDirectPcm(pcm(1, 24000), 24000, first);
  player.enqueueDirectPcm(pcm(1, 24000), 24000, second);
  player.markAudioDone('openai-run', 'openai-item');
  assert.deepEqual(receipts(events), []);
  ctx.sources[0].finish();
  ctx.currentTime = 1.265;
  player.stopResponse('openai-run', 'openai-item');
  assert.equal(ctx.sources[1].buffer.sampleRate, 24000);
  assert.deepEqual(receipts(events), [
    ['chunk', first], ['stopped', 'openai-run', 'openai-item', 250],
  ]);
  player.dispose();
});

test('binary without a matching context and audio received after dispose are ignored', async (t) => {
  const { player, ctx, events } = await setup(t);
  player.enqueuePcmBinary(pcm());
  player.dispose();
  player.enqueueContext(meta('late'));
  player.enqueuePcmBinary(pcm());
  player.enqueueDirectPcm(pcm());
  assert.equal(ctx.sources.length, 0);
  assert.deepEqual(receipts(events), []);
});

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MossVideoStreamer } = require('../src/services/videoStreamer.ts');
const { deferred, settle, makeStream, installVideoEnvironment, registerVideoCleanup } = require('./helpers/video.cjs');

const negotiated = {
  codec: 'vp8', fps: 5, bitrate_kbps: 2000, max_long_side: 1920, keyframe_interval_ms: 10000,
};

function createStreamer(t, source = 'screen', options = {}) {
  const packets = [];
  const ended = [];
  const streamer = new MossVideoStreamer({
    source,
    getSampleCount16k: () => 0x102030405060708n,
    onPacket: (packet) => packets.push(packet),
    onEnded: () => ended.push(source),
    ...options,
  });
  registerVideoCleanup(t, () => streamer.stop());
  return { streamer, packets, ended };
}

test('screen encoding never raises a server-negotiated 600 kbps budget to 1200 kbps', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer } = createStreamer(t);
  await streamer.start({ ...negotiated, bitrate_kbps: 600 });
  assert.equal(env.encoders[0].configs[0].bitrate, 600000);
});

test('HD sharing retains 1920x1080, 2 fps and the negotiated 2000 kbps', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer } = createStreamer(t);
  await streamer.start(negotiated);
  assert.deepEqual(env.screenRequests[0], {
    video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 5, max: 10 } },
    audio: false,
  });
  assert.deepEqual(env.encoders[0].configs[0], {
    codec: 'vp8', width: 1920, height: 1080, bitrate: 2000000, framerate: 2, latencyMode: 'realtime',
  });
  assert.equal(env.canvases[0].context.imageSmoothingQuality, 'high');
  assert.equal([...env.intervals.values()][0].ms, 500);
  assert.equal(env.encoders[0].encoded[0].options.keyFrame, true);
  assert.equal(env.frames[0].closedCount, 1);
});

test('screen respects lower resolution/fps and does not upscale smaller desktop captures', async (t) => {
  const env = installVideoEnvironment(t);
  env.screenResult = async () => makeStream('screen', 1365, 767);
  const { streamer } = createStreamer(t);
  await streamer.start({ ...negotiated, max_long_side: 1280, fps: 1, bitrate_kbps: 800 });
  const config = env.encoders[0].configs[0];
  assert.equal(config.width, 1280);
  assert.equal(config.height, 718);
  assert.equal(config.framerate, 1);
  assert.equal(config.bitrate, 800000);
  await streamer.start(negotiated);
  assert.equal(env.encoders[1].configs[0].width, 1364);
  assert.equal(env.encoders[1].configs[0].height, 766);
});

test('screen keeps the existing 2500 kbps local ceiling for larger server budgets', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer } = createStreamer(t);
  await streamer.start({ ...negotiated, bitrate_kbps: 4000, max_long_side: 4096 });
  assert.equal(env.encoders[0].configs[0].bitrate, 2500000);
  assert.equal(env.encoders[0].configs[0].width, 1920);
});

test('camera and screen run simultaneously with independent limits and packet tags', async (t) => {
  const env = installVideoEnvironment(t);
  const camera = createStreamer(t, 'camera');
  const screen = createStreamer(t, 'screen');
  await camera.streamer.start(negotiated);
  await screen.streamer.start(negotiated);
  const [cameraEncoder, screenEncoder] = env.encoders;
  assert.equal(cameraEncoder.configs[0].width, 640);
  assert.equal(cameraEncoder.configs[0].height, 480);
  assert.equal(cameraEncoder.configs[0].bitrate, 600000);
  assert.equal(cameraEncoder.configs[0].framerate, 3);
  assert.equal(screenEncoder.configs[0].width, 1920);
  cameraEncoder.emit(Uint8Array.of(1, 2), 'key');
  screenEncoder.emit(Uint8Array.of(3, 4), 'delta');
  for (const [packet, tag, keyframe, payload] of [
    [camera.packets[0], 0x05, 1, [1, 2]],
    [screen.packets[0], 0x06, 0, [3, 4]],
  ]) {
    assert.equal(packet[0], tag);
    assert.equal(new DataView(packet.buffer).getBigUint64(1, true), 0x102030405060708n);
    assert.equal(packet[9], keyframe);
    assert.deepEqual([...packet.subarray(10)], payload);
  }
  camera.streamer.stop();
  assert.equal(screen.streamer.isRunning(), true);
  assert.equal(screenEncoder.closedCount, 0);
  env.tickIntervals();
  screenEncoder.emit();
  assert.equal(screen.packets.length, 2);
});

test('camera respects negotiated bitrate below its own local 600 kbps ceiling', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer } = createStreamer(t, 'camera');
  await streamer.start({ ...negotiated, bitrate_kbps: 300, max_long_side: 320, fps: 1 });
  const config = env.encoders[0].configs[0];
  assert.equal(config.bitrate, 300000);
  assert.equal(config.width, 320);
  assert.equal(config.height, 240);
  assert.equal(config.framerate, 1);
});

for (const [codec, encodedCodec] of [['vp9', 'vp09.00.10.08'], ['h264', 'avc1.42001f'], ['avc', 'avc1.42001f']]) {
  test(`${codec} retains the negotiated codec mapping and H.264 Annex B mode`, async (t) => {
    const env = installVideoEnvironment(t);
    const { streamer } = createStreamer(t);
    await streamer.start({ ...negotiated, codec });
    const config = env.encoders[0].configs[0];
    assert.equal(config.codec, encodedCodec);
    if (codec !== 'vp9') assert.deepEqual(config.avc, { format: 'annexb' });
    else assert.equal(config.avc, undefined);
  });
}

test('backpressure and unreadable video skip encoding without allocating frames', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer } = createStreamer(t);
  await streamer.start(negotiated);
  env.encoders[0].encodeQueueSize = 4;
  env.tickIntervals();
  assert.equal(env.frames.length, 1);
  env.encoders[0].encodeQueueSize = 0;
  env.videos[0].readyState = 1;
  env.tickIntervals();
  assert.equal(env.frames.length, 1);
  env.videos[0].readyState = 4;
  env.tickIntervals();
  assert.equal(env.frames.length, 2);
  assert.equal(env.frames[1].closedCount, 1);
});

for (const errorName of ['NotReadableError', 'AbortError']) {
  test(`camera retries ${errorName} once after 350 ms`, async (t) => {
    const env = installVideoEnvironment(t);
    const stream = makeStream('camera', 640, 480);
    env.cameraResult = async () => {
      if (env.cameraRequests.length === 1) throw new DOMException('temporarily busy', errorName);
      return stream;
    };
    const { streamer } = createStreamer(t, 'camera');
    const starting = streamer.start(negotiated);
    await settle();
    assert.equal(env.cameraRequests.length, 1);
    env.advance(349);
    await settle();
    assert.equal(env.cameraRequests.length, 1);
    env.advance(1);
    await starting;
    assert.equal(env.cameraRequests.length, 2);
    assert.equal(streamer.isRunning(), true);
  });
}

test('camera permission rejection is not retried and does not allocate an encoder', async (t) => {
  const env = installVideoEnvironment(t);
  env.cameraResult = async () => { throw new DOMException('denied', 'NotAllowedError'); };
  const { streamer } = createStreamer(t, 'camera');
  await assert.rejects(streamer.start(negotiated), { name: 'NotAllowedError' });
  assert.equal(env.cameraRequests.length, 1);
  assert.equal(env.encoders.length, 0);
  assert.equal(env.timers.size, 0);
});

test('a second camera acquisition failure terminates the bounded retry', async (t) => {
  const env = installVideoEnvironment(t);
  env.cameraResult = async () => { throw new DOMException('busy', 'NotReadableError'); };
  const { streamer } = createStreamer(t, 'camera');
  const rejected = assert.rejects(streamer.start(negotiated), { name: 'NotReadableError' });
  await settle();
  env.advance(350);
  await rejected;
  assert.equal(env.cameraRequests.length, 2);
  assert.equal(env.timers.size, 0);
});

test('stop during camera retry delay prevents reacquiring the device', async (t) => {
  const env = installVideoEnvironment(t);
  env.cameraResult = async () => { throw new DOMException('busy', 'NotReadableError'); };
  const { streamer } = createStreamer(t, 'camera');
  const rejected = assert.rejects(streamer.start(negotiated), { name: 'AbortError' });
  await settle();
  streamer.stop();
  env.advance(350);
  await rejected;
  assert.equal(env.cameraRequests.length, 1);
  assert.equal(env.timers.size, 0);
});

test('stop while the screen picker is pending releases a late stream without starting encoding', async (t) => {
  const env = installVideoEnvironment(t);
  const capture = deferred();
  const stream = makeStream();
  env.screenResult = () => capture.promise;
  const { streamer } = createStreamer(t);
  const rejected = assert.rejects(streamer.start(negotiated), { name: 'AbortError' });
  streamer.stop();
  capture.resolve(stream);
  await rejected;
  assert.equal(stream.track.stopped, 1);
  assert.equal(env.encoders.length, 0);
  assert.equal(env.intervals.size, 0);
  assert.equal(streamer.isRunning(), false);
});

test('an older delayed start cannot replace or stop a newer successful capture', async (t) => {
  const env = installVideoEnvironment(t);
  const capture = deferred();
  const oldStream = makeStream();
  const newStream = makeStream('screen', 1920, 1080);
  env.screenResult = () => env.screenRequests.length === 1 ? capture.promise : Promise.resolve(newStream);
  const { streamer } = createStreamer(t);
  const oldRejected = assert.rejects(streamer.start(negotiated), { name: 'AbortError' });
  await streamer.start(negotiated);
  capture.resolve(oldStream);
  await oldRejected;
  assert.equal(oldStream.track.stopped, 1);
  assert.equal(newStream.track.stopped, 0);
  assert.equal(env.encoders.length, 1);
  assert.equal(env.encoders[0].closedCount, 0);
  assert.equal(streamer.isRunning(), true);
});

test('play failure releases the track and video attachment', async (t) => {
  const env = installVideoEnvironment(t);
  env.playResult = () => Promise.reject(new Error('play failed'));
  const { streamer } = createStreamer(t);
  await assert.rejects(streamer.start(negotiated), /play failed/);
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.videos[0].srcObject, null);
  assert.equal(env.videos[0].pausedCount, 1);
  assert.equal(env.intervals.size, 0);
});

test('stop while play is pending prevents later resurrection and detaches the video', async (t) => {
  const env = installVideoEnvironment(t);
  const playing = deferred();
  env.playResult = () => playing.promise;
  const { streamer } = createStreamer(t);
  const rejected = assert.rejects(streamer.start(negotiated), { name: 'AbortError' });
  await settle();
  streamer.stop();
  playing.resolve();
  await rejected;
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.videos[0].srcObject, null);
  assert.equal(env.encoders.length, 0);
  assert.equal(env.intervals.size, 0);
});

test('configure failure closes its encoder and releases the capture', async (t) => {
  const env = installVideoEnvironment(t);
  env.configureError = new Error('unsupported codec');
  const { streamer } = createStreamer(t);
  await assert.rejects(streamer.start(negotiated), /unsupported codec/);
  assert.equal(env.encoders[0].closedCount, 1);
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.videos[0].srcObject, null);
  assert.equal(streamer.isRunning(), false);
});

test('missing canvas context fails startup and releases the capture', async (t) => {
  const env = installVideoEnvironment(t);
  env.contextAvailable = false;
  const { streamer } = createStreamer(t);
  await assert.rejects(streamer.start(negotiated));
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.intervals.size, 0);
  assert.equal(streamer.isRunning(), false);
});

test('first-frame encode failure closes the frame, encoder and capture', async (t) => {
  const env = installVideoEnvironment(t);
  env.encodeError = new Error('encode failed');
  const { streamer } = createStreamer(t);
  await assert.rejects(streamer.start(negotiated), /encode failed/);
  assert.equal(env.frames[0].closedCount, 1);
  assert.equal(env.encoders[0].closedCount, 1);
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(streamer.isRunning(), false);
});

test('runtime encoder failure stops capture, clears its interval and reports the end once', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer, ended, packets } = createStreamer(t);
  await streamer.start(negotiated);
  const originalError = console.error;
  console.error = () => {};
  try {
    env.encoders[0].fail();
    env.encoders[0].fail();
  } finally { console.error = originalError; }
  env.encoders[0].emit();
  assert.equal(streamer.isRunning(), false);
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.encoders[0].closedCount, 1);
  assert.equal(env.intervals.size, 0);
  assert.deepEqual(ended, ['screen']);
  assert.equal(packets.length, 0);
});

for (const failingOperation of ['encodeError', 'drawError']) {
  test(`runtime ${failingOperation} stops its timer and releases media without an uncaught exception`, async (t) => {
    const env = installVideoEnvironment(t);
    const { streamer, ended } = createStreamer(t);
    await streamer.start(negotiated);
    env[failingOperation] = new Error('runtime failure');
    const originalError = console.error;
    console.error = () => {};
    try { assert.doesNotThrow(() => env.tickIntervals()); } finally { console.error = originalError; }
    assert.equal(streamer.isRunning(), false);
    assert.equal(env.streams[0].track.stopped, 1);
    assert.equal(env.encoders[0].closedCount, 1);
    assert.equal(env.intervals.size, 0);
    assert.deepEqual(ended, ['screen']);
    assert.ok(env.frames.every((frame) => frame.closedCount === 1));
  });
}

test('stale encoder output/errors after restart cannot affect the new stream', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer, packets, ended } = createStreamer(t);
  await streamer.start(negotiated);
  const oldEncoder = env.encoders[0];
  const oldOnEnded = env.streams[0].track.onended;
  const oldTick = [...env.intervals.values()][0].fn;
  await streamer.start(negotiated);
  oldEncoder.emit();
  oldOnEnded();
  oldTick();
  const originalError = console.error;
  console.error = () => {};
  try { oldEncoder.fail(); } finally { console.error = originalError; }
  assert.equal(packets.length, 0);
  assert.deepEqual(ended, []);
  assert.equal(streamer.isRunning(), true);
  assert.equal(env.streams[1].track.stopped, 0);
  assert.equal(env.encoders[1].encoded.length, 1);
  env.encoders[1].emit();
  assert.equal(packets.length, 1);
});

test('ended screen track frees resources once; explicit stop stays idempotent', async (t) => {
  const env = installVideoEnvironment(t);
  const { streamer, packets, ended } = createStreamer(t);
  await streamer.start(negotiated);
  const onEnded = env.streams[0].track.onended;
  onEnded();
  streamer.stop();
  streamer.stop();
  env.encoders[0].emit();
  assert.equal(env.streams[0].track.stopped, 1);
  assert.equal(env.streams[0].track.onended, null);
  assert.equal(env.encoders[0].closedCount, 1);
  assert.equal(env.videos[0].srcObject, null);
  assert.equal(env.intervals.size, 0);
  assert.deepEqual(ended, ['screen']);
  assert.equal(packets.length, 0);
});

test('metadata timeout is removed after metadata arrives and on stop', async (t) => {
  const env = installVideoEnvironment(t);
  const stream = makeStream('screen', 0, 0);
  env.screenResult = async () => stream;
  const { streamer } = createStreamer(t);
  const starting = streamer.start(negotiated);
  await settle();
  assert.equal(env.timers.size, 1);
  stream.width = 1920;
  stream.height = 1080;
  env.videos[0].onloadedmetadata();
  await starting;
  assert.equal(env.timers.size, 0);
  assert.equal(env.videos[0].onloadedmetadata, null);
  streamer.stop();
  assert.equal(env.timers.size, 0);
});

test('stop during metadata wait cancels the timeout and never starts an encoder', async (t) => {
  const env = installVideoEnvironment(t);
  const stream = makeStream('screen', 0, 0);
  env.screenResult = async () => stream;
  const { streamer } = createStreamer(t);
  const rejected = assert.rejects(streamer.start(negotiated), { name: 'AbortError' });
  await settle();
  assert.equal(env.timers.size, 1);
  streamer.stop();
  env.advance(600);
  await rejected;
  assert.equal(env.timers.size, 0);
  assert.equal(env.videos[0].onloadedmetadata, null);
  assert.equal(stream.track.stopped, 1);
  assert.equal(env.encoders.length, 0);
});

test('missing metadata still uses the existing HD fallback dimensions after 600 ms', async (t) => {
  const env = installVideoEnvironment(t);
  env.screenResult = async () => makeStream('screen', 0, 0);
  const { streamer } = createStreamer(t);
  const starting = streamer.start(negotiated);
  await settle();
  env.advance(600);
  await starting;
  assert.equal(env.encoders[0].configs[0].width, 1920);
  assert.equal(env.encoders[0].configs[0].height, 1080);
  assert.equal(env.timers.size, 0);
  assert.equal(env.videos[0].onloadedmetadata, null);
});

test('packets preserve the audio sample clock at capture despite delayed encoder output', async (t) => {
  const env = installVideoEnvironment(t);
  let audioSamples = 16000n;
  const { streamer, packets } = createStreamer(t, 'screen', { getSampleCount16k: () => audioSamples });
  await streamer.start(negotiated);
  audioSamples = 32000n;
  env.encoders[0].callbacks.output({ timestamp: env.frames[0].options.timestamp,
    byteLength: 1, type: 'key', copyTo: (dst) => dst.set([1]) });
  assert.equal(new DataView(packets[0].buffer).getBigUint64(1, true), 16000n);
});

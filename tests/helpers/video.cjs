const assert = require('node:assert/strict');
const cleanups = new WeakMap();

function registerVideoCleanup(t, cleanup) {
  cleanups.get(t).push(cleanup);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

async function settle() {
  // Media acquisition, play(), and start() each cross an asynchronous boundary.
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

function makeStream(kind = 'screen', width = 3840, height = 2160) {
  const track = {
    kind: 'video',
    onended: null,
    stopped: 0,
    stop() { this.stopped += 1; },
  };
  return {
    kind, width, height, track,
    getVideoTracks: () => [track],
    getTracks: () => [track],
  };
}

function installVideoEnvironment(t) {
  cleanups.set(t, []);
  const saved = new Map();
  function setGlobal(key, value) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const intervals = new Map();
  const env = {
    cameraRequests: [], screenRequests: [], streams: [], videos: [], canvases: [], encoders: [], frames: [],
    timers, intervals,
    cameraResult: null, screenResult: null, playResult: null,
    configureError: null, encodeError: null, drawError: null, contextAvailable: true,
    makeStream,
    advance(ms) {
      const target = now + ms;
      while (true) {
        const next = [...timers.entries()].filter(([, item]) => item.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, item] = next;
        now = item.at;
        timers.delete(id);
        item.fn();
      }
      now = target;
    },
    tickIntervals() {
      for (const item of [...intervals.values()]) item.fn();
    },
  };
  const timeout = (fn, ms = 0) => {
    const id = nextTimer++;
    timers.set(id, { fn, at: now + ms });
    return id;
  };
  const interval = (fn, ms) => {
    const id = nextTimer++;
    intervals.set(id, { fn, ms });
    return id;
  };
  setGlobal('setTimeout', timeout);
  setGlobal('clearTimeout', (id) => timers.delete(id));
  setGlobal('window', {
    setTimeout: timeout, clearTimeout: (id) => timers.delete(id),
    setInterval: interval, clearInterval: (id) => intervals.delete(id),
  });
  setGlobal('performance', { now: () => now });
  setGlobal('navigator', { mediaDevices: {
    async getUserMedia(constraints) {
      env.cameraRequests.push(constraints);
      if (env.cameraResult) return env.cameraResult(constraints);
      const stream = makeStream('camera', 640, 480);
      env.streams.push(stream);
      return stream;
    },
    async getDisplayMedia(constraints) {
      env.screenRequests.push(constraints);
      if (env.screenResult) return env.screenResult(constraints);
      const stream = makeStream();
      env.streams.push(stream);
      return stream;
    },
  } });
  setGlobal('document', {
    createElement(name) {
      if (name === 'video') {
        const el = {
          srcObject: null, muted: false, playsInline: false, readyState: 4,
          onloadedmetadata: null, pausedCount: 0,
          get videoWidth() { return this.srcObject?.width ?? 0; },
          get videoHeight() { return this.srcObject?.height ?? 0; },
          play() { return env.playResult ? env.playResult(this) : Promise.resolve(); },
          pause() { this.pausedCount += 1; },
        };
        env.videos.push(el);
        return el;
      }
      assert.equal(name, 'canvas');
      const context = {
        draws: [], imageSmoothingEnabled: false, imageSmoothingQuality: 'low',
        drawImage(...args) {
          if (env.drawError) throw env.drawError;
          this.draws.push(args);
        },
      };
      const canvas = { width: 0, height: 0, context,
        getContext: () => env.contextAvailable ? context : null };
      env.canvases.push(canvas);
      return canvas;
    },
  });
  setGlobal('VideoEncoder', class {
    state = 'unconfigured';
    encodeQueueSize = 0;
    configs = [];
    encoded = [];
    closedCount = 0;
    emittedCount = 0;
    constructor(callbacks) { this.callbacks = callbacks; env.encoders.push(this); }
    configure(config) {
      this.configs.push(config);
      if (env.configureError) throw env.configureError;
      this.state = 'configured';
    }
    encode(frame, options) {
      if (env.encodeError) throw env.encodeError;
      this.encoded.push({ frame, options });
    }
    close() { this.closedCount += 1; this.state = 'closed'; }
    emit(bytes = Uint8Array.of(17, 34, 51), type = 'key') {
      const timestamp = this.encoded[this.emittedCount++]?.frame.options.timestamp ?? -1;
      this.callbacks.output({ timestamp, byteLength: bytes.length, type, copyTo: (dst) => dst.set(bytes) });
    }
    fail(error = new Error('encoder failed')) { this.callbacks.error(error); }
  });
  setGlobal('VideoFrame', class {
    closedCount = 0;
    constructor(canvas, options) { this.canvas = canvas; this.options = options; env.frames.push(this); }
    close() { this.closedCount += 1; }
  });

  t.after(() => {
    for (const cleanup of cleanups.get(t)) cleanup();
    cleanups.delete(t);
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return env;
}

module.exports = { deferred, settle, makeStream, installVideoEnvironment, registerVideoCleanup };

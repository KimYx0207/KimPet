const assert = require('node:assert/strict');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function settle() {
  // Flush async media setup without sleeping or accessing a real device.
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

function installClientEnvironment(t) {
  const saved = new Map();
  const setGlobal = (name, value) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  const json = [];
  const binary = [];
  const events = new Map();
  const timers = new Map();
  const audioContexts = [];
  const micRequests = [];
  const streams = [];
  const worklets = [];
  const revokedUrls = [];
  const moduleBlobs = [];
  const calls = {};
  let nextId = 1;
  let clock = 0;
  let getUserMedia = async () => makeStream();
  let addModule = async () => {};
  let createContextError = null;
  let contextState = 'running';
  let resume = async () => {};
  const makeNode = () => ({
    connections: [], disconnectCount: 0,
    connect(node) { this.connections.push(node); },
    disconnect() { this.disconnectCount += 1; this.connections = []; },
  });
  function makeStream() {
    const track = { stopped: 0, stop() { this.stopped += 1; } };
    const stream = { track, getTracks: () => [track] };
    streams.push(stream);
    return stream;
  }
  class FakeAudioContext {
    constructor() {
      if (createContextError) throw createContextError;
      this.state = contextState;
      this.sampleRate = 48000;
      this.currentTime = 0;
      this.destination = {};
      this.closeCount = 0;
      this.sources = [];
      this.gains = [];
      this.processors = [];
      this.audioWorklet = { addModule: (...args) => addModule(...args) };
      audioContexts.push(this);
    }
    async resume() { await resume(); this.state = 'running'; }
    async close() { this.closeCount += 1; this.state = 'closed'; }
    createMediaStreamSource() { const n = makeNode(); this.sources.push(n); return n; }
    createGain() { const n = { ...makeNode(), gain: { value: 1 } }; this.gains.push(n); return n; }
    createScriptProcessor() {
      const n = { ...makeNode(), onaudioprocess: null };
      this.processors.push(n);
      return n;
    }
  }
  class FakeAudioWorkletNode {
    constructor(ctx, name, options) {
      assert.notEqual(ctx.state, 'closed', 'cannot create a worklet on a closed context');
      Object.assign(this, makeNode());
      this.name = name;
      this.options = options;
      this.port = { messages: [], onmessage: null, closed: 0,
        postMessage(msg) { this.messages.push(msg); }, close() { this.closed += 1; } };
      worklets.push(this);
    }
  }
  const api = {
    mossSendJson: (msg) => json.push(msg),
    mossSendBinary: (bytes) => binary.push(new Uint8Array(bytes)),
    mossConnect: (config) => { calls.connect = config; },
    mossDisconnect: () => { calls.disconnect = (calls.disconnect || 0) + 1; },
  };
  for (const kind of ['Open', 'Json', 'Binary', 'Close', 'Error']) {
    const name = `onMoss${kind}`;
    events.set(kind, new Set());
    api[name] = (fn) => { events.get(kind).add(fn); return () => events.get(kind).delete(fn); };
  }
  setGlobal('window', {
    mosspuff: api,
    setInterval: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms, at: clock + ms, repeat: true }); return id; },
    clearInterval: (id) => timers.delete(id),
    setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms, at: clock + ms, repeat: false }); return id; },
    clearTimeout: (id) => timers.delete(id),
  });
  setGlobal('navigator', { mediaDevices: {
    getUserMedia: (constraints) => { micRequests.push(constraints); return getUserMedia(constraints); },
  } });
  setGlobal('AudioContext', FakeAudioContext);
  setGlobal('AudioWorkletNode', FakeAudioWorkletNode);
  t.mock.method(URL, 'createObjectURL', (blob) => {
    const url = `blob:test-${nextId++}`;
    moduleBlobs.push({ url, blob });
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', (url) => revokedUrls.push(url));
  const restore = () => {
    for (const [name, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, name, desc);
      else delete globalThis[name];
    }
  };
  return {
    json, binary, events, timers, audioContexts, micRequests, streams, worklets, revokedUrls, moduleBlobs, calls,
    makeStream, restore,
    emit: (kind, msg) => { for (const fn of [...events.get(kind)]) fn(msg); },
    setGetUserMedia: (fn) => { getUserMedia = fn; },
    setAddModule: (fn) => { addModule = fn; },
    setContextError: (err) => { createContextError = err; },
    setResume: (fn) => { contextState = 'suspended'; resume = fn; },
    advance: (ms) => {
      const end = clock + ms;
      while (true) {
        const next = [...timers.entries()].filter(([, item]) => item.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, item] = next;
        clock = item.at;
        if (item.repeat) item.at += item.ms;
        else timers.delete(id);
        item.fn();
      }
      clock = end;
    },
  };
}

function callbacks() {
  const observed = {};
  const handlers = {};
  for (const name of ['onConnectionChange', 'onTranscriptChange', 'onAudioLevel', 'onMicLevel',
    'onUserSpeechChange', 'onAssistantSpeakingChange', 'onInterrupted', 'onToolActivity',
    'onModelExpression', 'onVideoStateChange', 'onMediaStateChange', 'onError']) {
    observed[name] = [];
    handlers[name] = (...args) => observed[name].push(args);
  }
  return { observed, handlers };
}

const config = {
  providers: [], activeProviderId: '', apiKey: 'test-key-not-a-real-credential',
  model: 'moss-live-1.1', voiceId: '', idleTimeoutS: 10,
};

const negotiated = {
  codec: 'vp8', fps: 5, bitrate_kbps: 450,
  max_long_side: 1280, keyframe_interval_ms: 10000,
};

module.exports = { deferred, settle, installClientEnvironment, callbacks, config, negotiated };

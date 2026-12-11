const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createUiHarness } = require('./helpers/ui.cjs');

function setup(t, visible = true) {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const frames = new Map();
  const intervals = new Map();
  let next = 0;
  let ready = 0;
  let draws = 0;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    devicePixelRatio: 1,
    requestAnimationFrame: (fn) => { frames.set(++next, fn); return next; },
    cancelAnimationFrame: (id) => frames.delete(id),
    setInterval: (fn) => { intervals.set(++next, fn); return next; },
    clearInterval: (id) => intervals.delete(id),
    addEventListener() {}, removeEventListener() {},
    mosspuff: { notifyRendererReady: () => { ready += 1; }, endWindowDrag() {}, getCursorScreenPoint: async () => ({ x: 0, y: 0 }), getWindowBounds: async () => ({ x: 0, y: 0, width: 360, height: 440 }) },
  } });
  const context = new Proxy({
    clearRect: () => { draws += 1; },
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
  }, { get: (target, key) => key in target ? target[key] : () => {} });
  const harness = createUiHarness(t, {}, { canvas: { getContext: () => context } });
  t.after(() => { if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else delete globalThis.window; });
  const { FluffPetCanvas } = harness.load('src/components/FluffPetCanvas.tsx');
  const props = { visible, theme: { furCore: '#111', furMid: '#222', furTip: '#333', eyeColor: '#fff', eyeGlow: '#fff', accent: '#fff', cheek: '#fff' }, characterMode: 'devil', bodyStyle: 'fluff', expression: 'idle', connectionState: 'disconnected', audioLevel: 0, isUserSpeaking: false, isVisionActive: false, onPetClick() {}, onPetDizzy() {}, onWheelScale() {}, onContextMenu() {}, onHoverChange() {} };
  const render = () => harness.render(() => FluffPetCanvas(props));
  const frame = () => {
    const scheduled = frames.entries().next().value;
    assert.ok(scheduled, 'an animation frame must be scheduled');
    frames.delete(scheduled[0]);
    scheduled[1](1000);
  };
  render();
  return { props, render, frame, frames, intervals, ready: () => ready, draws: () => draws };
}

test('hiding the pet cancels drawing and cursor polling, and showing resumes one loop', (t) => {
  const env = setup(t);
  env.frame();
  assert.equal(env.frames.size, 1);
  assert.equal(env.intervals.size, 1);
  env.props.visible = false;
  env.render();
  assert.equal(env.frames.size, 0, 'no hidden drawing loop remains');
  assert.equal(env.intervals.size, 0, 'no hidden cursor IPC polling remains');
  env.props.visible = true;
  env.render();
  assert.equal(env.frames.size, 1);
  assert.equal(env.intervals.size, 1);
  env.frame();
  assert.equal(env.ready(), 1, 'restoring the window must not repeat renderer initialization');
});

test('a hidden startup paints one readiness frame so the native window can be shown', (t) => {
  const env = setup(t, false);
  env.frame();
  assert.equal(env.ready(), 1);
  assert.equal(env.draws(), 1);
  assert.equal(env.frames.size, 0, 'the startup readiness frame must not become a hidden animation loop');
  assert.equal(env.intervals.size, 0);
});

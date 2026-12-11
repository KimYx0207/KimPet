const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');

// Run actual component handlers with deterministic hooks and IPC. This harness
// checks state transitions, not browser layout, focus or real Electron behavior.
function createUiHarness(t, replacements = {}, hostElements = {}) {
  let cursor = 0;
  const slots = [];
  const effects = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const React = {
    createElement(type, props, ...children) {
      // Match the ref-before-effect ordering when a test supplies a host surface.
      if (typeof type === 'string' && hostElements[type] && props?.ref) props.ref.current = hostElements[type];
      return { type, props: { ...props, children: children.flat(Infinity) } };
    },
    useState(initial) {
      const key = cursor++;
      if (!(key in slots)) slots[key] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[key].value, (value) => { slots[key].value = typeof value === 'function' ? value(slots[key].value) : value; }];
    },
    useRef(initial) { const key = cursor++; return slots[key] ||= { current: initial }; },
    useMemo(fn, deps) {
      const key = cursor++;
      if (!slots[key] || !same(slots[key].deps, deps)) slots[key] = { value: fn(), deps };
      return slots[key].value;
    },
    useCallback(fn, deps) { return React.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const key = cursor++;
      if (!slots[key] || !same(slots[key].deps, deps)) {
        const previous = slots[key];
        slots[key] = { deps, cleanup: null };
        effects.push(() => { previous?.cleanup?.(); slots[key].cleanup = fn(); });
      }
    },
    useSyncExternalStore(_subscribe, getSnapshot) { cursor++; return getSnapshot(); },
  };
  React.default = React;
  React.__esModule = true;
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const js = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    const requireLocal = (id) => {
      if (id === 'react') return React;
      if (id === 'lucide-react') return new Proxy({}, { get: (_, key) => `icon:${String(key)}` });
      if (replacements[id]) return replacements[id];
      if (id.startsWith('.')) {
        const resolved = path.resolve(path.dirname(filename), id);
        for (const candidate of [resolved, `${resolved}.ts`, `${resolved}.tsx`]) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return load(candidate);
        }
      }
      return require(id);
    };
    new Function('require', 'module', 'exports', js)(requireLocal, module, module.exports);
    return module.exports;
  }
  t.after(() => { for (const slot of slots) slot?.cleanup?.(); });
  return {
    load: (relative) => load(path.join(root, relative)),
    render(Component) {
      cursor = 0;
      const tree = Component();
      for (const effect of effects.splice(0)) effect();
      return tree;
    },
  };
}

function nodes(tree) {
  const result = [];
  function visit(node, parent) {
    if (!node || typeof node !== 'object') return;
    node.parent = parent;
    result.push(node);
    for (const child of node.props?.children || []) visit(child, node);
  }
  visit(tree, null);
  return result;
}
function text(node) {
  return (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : String(child ?? '')).join('');
}
function disabled(node) {
  for (let current = node; current; current = current.parent) if (current.props.disabled) return true;
  return false;
}
async function settle() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

module.exports = { createUiHarness, nodes, text, disabled, settle, deferred };

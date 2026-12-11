const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { createDefaultConfig } = require('../../shared/config.ts');

// Exercise actual main-process handlers with Electron windows/permissions mocked.
// Filesystem operations and the avatar transaction are real temporary files.
function createMainHarness(t) {
  const root = path.resolve(__dirname, '../..');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kimpet-main-'));
  const state = { config: createDefaultConfig(), failSave: false, sources: [], permissions: {}, windows: [], calls: [], dialogPath: '' };
  const ipc = new EventEmitter();
  const handles = new Map();
  ipc.handle = (channel, listener) => handles.set(channel, listener);
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.visible = Boolean(options.show); state.windows.push(this);
      const wc = this.webContents = new EventEmitter();
      wc.id = state.windows.length; wc.mainFrame = { url: '' };
      wc.isDestroyed = () => false; wc.getURL = () => wc.mainFrame.url;
      wc.send = (...args) => state.calls.push(['send', wc.id, ...args]);
      wc.setWindowOpenHandler = fn => { this.openHandler = fn; };
      wc.setZoomFactor = () => {};
      wc.executeJavaScript = async script => {
        const payload = /data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)/.exec(script);
        return Boolean(payload && Buffer.from(payload[1], 'base64').toString().startsWith('valid-image'));
      };
    }
    isDestroyed() { return Boolean(this.destroyed); } isVisible() { return this.visible; } isMinimized() { return false; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    setMenu() {} setAlwaysOnTop(flag) { this.alwaysOnTop = flag; }
    setIgnoreMouseEvents() {} setVisibleOnAllWorkspaces() {}
    getBounds() { return { x: 0, y: 0, width: this.options.width, height: this.options.height }; }
    getPosition() { return [0, 0]; } setBounds() {} show() { this.visible = true; this.emit('show'); }
    showInactive() { this.show(); } moveTop() {} focus() {} hide() { this.visible = false; this.emit('hide'); }
    loadFile(file, options) { const url = new URL(pathToFileURL(file)); for (const [key, value] of Object.entries(options?.query || {})) url.searchParams.set(key, value); this.webContents.mainFrame.url = url.href; }
    loadURL(url) { this.webContents.mainFrame.url = url; }
    static fromWebContents(wc) { return state.windows.find(win => win.webContents === wc); }
  }
  let ready;
  const app = new EventEmitter();
  Object.assign(app, { isPackaged: false, getVersion: () => '1.0.2', getAppPath: () => root, getPath: () => userData, requestSingleInstanceLock: () => true, quit() { state.calls.push(['quit']); }, setLoginItemSettings() {}, whenReady: () => ({ then(fn) { ready = fn; return { catch() {} }; } }) });
  const native = { isEmpty: () => false, resize() { return this; }, setTemplateImage() {} };
  const electron = {
    app, BrowserWindow: Window, ipcMain: ipc,
    nativeImage: { createFromPath: () => native, createEmpty: () => native, createFromBuffer: bytes => ({ isEmpty: () => !bytes.toString().startsWith('valid-image') }) },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }), getAllDisplays: () => [], getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    session: { defaultSession: { setPermissionCheckHandler: fn => { state.permissions.check = fn; }, setPermissionRequestHandler: fn => { state.permissions.request = fn; }, setDisplayMediaRequestHandler: fn => { state.permissions.display = fn; } } },
    desktopCapturer: { getSources: async () => state.sources },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [state.dialogPath] }), showErrorBox: (...args) => state.calls.push(['error', ...args]) },
    shell: { openExternal: async url => { state.calls.push(['external', url]); } },
    Menu: { setApplicationMenu() {}, buildFromTemplate: template => ({ template, popup(options) { state.calls.push(['popup', template, options]); } }) },
    Tray: class extends EventEmitter { setToolTip() {} setContextMenu(menu) { state.trayMenu = menu.template; } isDestroyed() { return false; } },
  };
  const config = {
    loadConfig: () => structuredClone(state.config),
    saveConfig: patch => {
      if (state.failSave) throw new Error('disk full');
      state.config = { ...state.config, ...patch };
      state.calls.push(['save', patch]); return structuredClone(state.config);
    },
  };
  class Proxy {
    connect(options) { state.calls.push(['connect', options]); } sendJson() {} sendBinary() {} gracefulClose() { state.calls.push(['gracefulClose']); } forceClose() { state.calls.push(['forceClose']); }
  }
  const target = require.resolve('../../electron/main.ts');
  const load = Module._load, argv = process.argv, timer = global.setTimeout;
  delete require.cache[target];
  Module._load = function(id, parent, main) {
    if (id === 'electron') return electron;
    if (parent?.filename === target && id === './config') return config;
    if (parent?.filename === target && id === './mossProxy') return { MossLiveProxy: Proxy };
    return load.call(this, id, parent, main);
  };
  try {
    process.argv = [process.execPath, 'test-main', '--capture-preview'];
    global.setTimeout = () => 0;
    require(target); ready();
  } finally { Module._load = load; process.argv = argv; global.setTimeout = timer; }
  t.after(() => { app.emit('before-quit'); delete require.cache[target]; fs.rmSync(userData, { recursive: true, force: true }); });
  const mainWindow = state.windows[0];
  const event = () => ({ sender: mainWindow.webContents, senderFrame: mainWindow.webContents.mainFrame });
  return { ...state, state, userData, mainWindow, ipc, event, invoke: (channel, ...args) => handles.get(channel)(event(), ...args), invokeAs: (channel, e, ...args) => handles.get(channel)(e, ...args) };
}
module.exports = { createMainHarness };

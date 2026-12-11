// Test-only bridge. The application bundle is real; all external operations are
// served by the smoke runner's in-memory IPC handler, never the production main.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (method, ...args) => ipcRenderer.invoke('ui-smoke:invoke', method, ...args);
const listen = (name) => (callback) => {
  const handler = (_event, value) => callback(value);
  ipcRenderer.on(`ui-smoke:${name}`, handler);
  return () => ipcRenderer.removeListener(`ui-smoke:${name}`, handler);
};
const noop = () => {};

contextBridge.exposeInMainWorld('mosspuff', {
  loadConfig: () => invoke('loadConfig'),
  saveConfig: (patch) => invoke('saveConfig', patch),
  onConfigChanged: listen('config'),
  getConnectionStatus: () => invoke('getConnectionStatus'),
  onConnectionStatusChanged: listen('connection'),
  loadCustomAvatar: () => invoke('loadCustomAvatar'),
  pickCustomAvatar: () => invoke('pickCustomAvatar'),
  clearCustomAvatar: () => invoke('clearCustomAvatar'),
  onCustomAvatarChanged: listen('avatar'),
  getScreenSources: () => invoke('getScreenSources'),
  setPreferredScreenSource: (id) => invoke('setPreferredScreenSource', id),
  fetchVoices: () => invoke('fetchVoices'),
  getCursorScreenPoint: () => invoke('getCursorScreenPoint'),
  getWindowBounds: () => invoke('getWindowBounds'),
  showPetContextMenu: () => invoke('showPetContextMenu'),
  getWindowVisibility: () => invoke('getWindowVisibility'),
  onWindowVisibilityChanged: listen('visibility'),
  getUpdateStatus: () => invoke('getUpdateStatus'),
  checkForUpdates: () => invoke('checkForUpdates'),
  downloadUpdate: () => invoke('downloadUpdate'),
  installUpdate: () => invoke('installUpdate'),
  onUpdateStatusChanged: listen('update'),
  stepPetScale: (delta) => invoke('stepPetScale', delta),
  onPreviewExpressionChanged: listen('expression'),
  onSettingsOpenChange: listen('settings'),
  onMicLevelChanged: listen('microphone'),
  onSecondInstanceWake: listen('wake'),
  onConnectCommand: listen('connect'),
  onMossOpen: listen('transport-open'),
  onMossJson: listen('transport-json'),
  onMossBinary: listen('transport-binary'),
  onMossClose: listen('transport-close'),
  onMossError: listen('transport-error'),
  requestConnect: () => invoke('unexpectedConnection'),
  mossConnect: () => invoke('unexpectedConnection'),
  requestDisconnect: noop,
  mossDisconnect: noop,
  mossSendJson: noop,
  mossSendBinary: noop,
  setIgnoreMouseEvents: noop,
  setTopInteractive: (active) => invoke('setTopInteractive', active),
  setQuickExprInteractive: noop,
  startWindowDrag: () => invoke('startWindowDrag'),
  moveWindowDrag: noop,
  endWindowDrag: noop,
  notifyRendererReady: noop,
  minimizeToTray: noop,
  quitApp: noop,
  openExternal: noop,
  toggleSettingsWindow: noop,
  closeSettingsWindow: noop,
  setPreviewExpression: noop,
  reportConnectionStatus: noop,
  reportMicLevel: noop,
});

import { contextBridge, ipcRenderer } from 'electron';
import type { StoredConfig, VoiceInfo, ScreenSourceInfo, MossPuffApi, PetExpression, ConnectionState, ProviderProtocol, AppUpdateStatus } from '../shared/contracts';

let activeConnectionId: string | null = null;
function onTransport<T>(channel: string, callback: (data: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, envelope: { connectionId: string; data: T }) => {
    if (activeConnectionId && envelope?.connectionId === activeConnectionId) callback(envelope.data);
  };
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: MossPuffApi = {
  // Window control (DPI-safe drag with locked dimensions)
  setIgnoreMouseEvents: (ignore: boolean) => {
    ipcRenderer.send('window:set-ignore-mouse', ignore);
  },
  setTopInteractive: (active: boolean) => {
    ipcRenderer.send('window:set-top-interactive', Boolean(active));
  },
  setQuickExprInteractive: (open: boolean) => {
    ipcRenderer.send('window:set-quick-expr-open', Boolean(open));
  },
  startWindowDrag: () => {
    ipcRenderer.send('window:drag-start');
  },
  moveWindowDrag: () => {
    ipcRenderer.send('window:drag-move');
  },
  endWindowDrag: () => {
    ipcRenderer.send('window:drag-end');
  },
  stepPetScale: (delta: number): Promise<number> => {
    return ipcRenderer.invoke('pet:step-scale', delta);
  },
  notifyRendererReady: () => {
    ipcRenderer.send('app:renderer-ready');
  },
  getCursorScreenPoint: (): Promise<{ x: number; y: number }> => {
    return ipcRenderer.invoke('window:get-cursor');
  },
  getWindowBounds: (): Promise<{ x: number; y: number; width: number; height: number }> => {
    return ipcRenderer.invoke('window:get-bounds');
  },
  minimizeToTray: () => {
    ipcRenderer.send('window:hide');
  },
  quitApp: () => {
    ipcRenderer.send('app:quit');
  },
  openExternal: (url: string) => {
    ipcRenderer.send('app:open-external', url);
  },
  showPetContextMenu: () => ipcRenderer.send('pet:context-menu'),
  getWindowVisibility: () => ipcRenderer.invoke('window:get-visibility'),
  onWindowVisibilityChanged: cb => {
    const handler = (_e: Electron.IpcRendererEvent, visible: boolean) => cb(visible);
    ipcRenderer.on('window:visibility-changed', handler);
    return () => ipcRenderer.removeListener('window:visibility-changed', handler);
  },
  getUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateStatusChanged: cb => {
    const handler = (_e: Electron.IpcRendererEvent, status: AppUpdateStatus) => cb(status);
    ipcRenderer.on('update:status-changed', handler);
    return () => ipcRenderer.removeListener('update:status-changed', handler);
  },

  // Side settings window
  toggleSettingsWindow: () => {
    ipcRenderer.send('settings:toggle');
  },
  closeSettingsWindow: () => {
    ipcRenderer.send('settings:close');
  },
  onSettingsOpenChange: (cb: (open: boolean) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, open: boolean) => cb(open);
    ipcRenderer.on('settings:open-changed', handler);
    return () => ipcRenderer.removeListener('settings:open-changed', handler);
  },

  // Config & live sync
  loadConfig: (): Promise<StoredConfig> => ipcRenderer.invoke('config:load'),
  saveConfig: (patch: Partial<StoredConfig>): Promise<StoredConfig> =>
    ipcRenderer.invoke('config:save', patch),
  onConfigChanged: (cb: (cfg: StoredConfig) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, cfg: StoredConfig) => cb(cfg);
    ipcRenderer.on('config:changed', handler);
    return () => ipcRenderer.removeListener('config:changed', handler);
  },
  pickCustomAvatar: (): Promise<{
    ok: boolean;
    canceled?: boolean;
    fileName?: string;
    dataUrl?: string;
    error?: string;
  }> => ipcRenderer.invoke('avatar:pick'),
  loadCustomAvatar: (): Promise<{ fileName: string; dataUrl: string | null }> =>
    ipcRenderer.invoke('avatar:load'),
  clearCustomAvatar: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('avatar:clear'),
  onCustomAvatarChanged: (cb: (dataUrl: string | null) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, dataUrl: string | null) => cb(dataUrl);
    ipcRenderer.on('avatar:changed', handler);
    return () => ipcRenderer.removeListener('avatar:changed', handler);
  },
  setPreviewExpression: (expr: PetExpression | null) => {
    ipcRenderer.send('pet:set-preview-expr', expr);
  },
  onPreviewExpressionChanged: (cb: (expr: PetExpression | null) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, expr: PetExpression | null) => cb(expr);
    ipcRenderer.on('pet:preview-expr-changed', handler);
    return () => ipcRenderer.removeListener('pet:preview-expr-changed', handler);
  },

  // Cross-window connection controls & status sync
  requestConnect: () => {
    ipcRenderer.send('pet:connect-command', 'connect');
  },
  requestDisconnect: () => {
    ipcRenderer.send('pet:connect-command', 'disconnect');
  },
  onConnectCommand: (cb: (action: 'connect' | 'disconnect') => void) => {
    const handler = (_e: Electron.IpcRendererEvent, action: 'connect' | 'disconnect') =>
      cb(action);
    ipcRenderer.on('pet:connect-command', handler);
    return () => ipcRenderer.removeListener('pet:connect-command', handler);
  },
  reportConnectionStatus: (status: { state: ConnectionState; detail?: string }) => {
    ipcRenderer.send('pet:report-connection-status', status);
  },
  getConnectionStatus: (): Promise<{ state: ConnectionState; detail?: string }> =>
    ipcRenderer.invoke('pet:get-connection-status'),
  onConnectionStatusChanged: (cb: (status: { state: ConnectionState; detail?: string }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      status: { state: ConnectionState; detail?: string }
    ) => cb(status);
    ipcRenderer.on('pet:connection-status-changed', handler);
    return () => ipcRenderer.removeListener('pet:connection-status-changed', handler);
  },
  reportMicLevel: (level: number) => {
    ipcRenderer.send('pet:report-mic-level', level);
  },
  onMicLevelChanged: (cb: (level: number) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, level: number) => cb(level);
    ipcRenderer.on('pet:mic-level-changed', handler);
    return () => ipcRenderer.removeListener('pet:mic-level-changed', handler);
  },
  onSecondInstanceWake: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('app:second-instance-wake', handler);
    return () => ipcRenderer.removeListener('app:second-instance-wake', handler);
  },

  // Screen capture sources
  getScreenSources: (): Promise<ScreenSourceInfo[]> =>
    ipcRenderer.invoke('media:get-screen-sources'),
  setPreferredScreenSource: (sourceId: string): Promise<void> =>
    ipcRenderer.invoke('media:set-screen-source', sourceId),

  // Voice list helper
  fetchVoices: (
    apiKey: string,
    baseUrl?: string
  ): Promise<{ ok: boolean; voices: VoiceInfo[]; error?: string }> =>
    ipcRenderer.invoke('moss:fetch-voices', apiKey, baseUrl),

  // Generic Realtime WebSocket proxy (MOSS-Live / OpenAI Realtime / Custom WS)
  mossConnect: (options: {
    apiKey: string;
    baseUrl?: string;
    model?: string;
    protocol?: ProviderProtocol;
    user?: string;
  }) => {
    activeConnectionId = globalThis.crypto.randomUUID();
    ipcRenderer.send('moss:connect', { ...options, connectionId: activeConnectionId });
  },
  mossSendJson: (payload: Record<string, unknown>) => {
    ipcRenderer.send('moss:send-json', payload);
  },
  mossSendBinary: (bytes: Uint8Array) => {
    ipcRenderer.send('moss:send-binary', bytes);
  },
  mossDisconnect: () => {
    activeConnectionId = null;
    ipcRenderer.send('moss:disconnect');
  },

  // Envelopes are filtered here before reaching newly registered listeners.
  onMossOpen: cb => onTransport('moss:open', cb),
  onMossJson: cb => onTransport('moss:json', cb),
  onMossBinary: cb => onTransport('moss:binary', cb),
  onMossClose: cb => onTransport('moss:close', cb),
  onMossError: cb => onTransport('moss:error', cb),
};

contextBridge.exposeInMainWorld('mosspuff', api);

import { contextBridge, ipcRenderer, webFrame } from 'electron';
import type { StoredConfig } from './config';

export interface VoiceInfo {
  id: string;
  name: string;
}

export interface ScreenSourceInfo {
  id: string;
  name: string;
}

const api = {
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
  setZoomFactor: (factor: number) => {
    const clamped = Math.max(0.5, Math.min(1.4, Number(factor) || 0.78));
    webFrame.setZoomFactor(clamped);
  },
  stepPetScale: (delta: number): Promise<number> => {
    return ipcRenderer.invoke('pet:step-scale', delta);
  },
  notifyRendererReady: () => {
    ipcRenderer.send('app:renderer-ready');
  },
  setAlwaysOnTop: (flag: boolean) => {
    ipcRenderer.send('window:set-always-on-top', flag);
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
  setPreviewExpression: (expr: string | null) => {
    ipcRenderer.send('pet:set-preview-expr', expr);
  },
  onPreviewExpressionChanged: (cb: (expr: string | null) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, expr: string | null) => cb(expr);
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
  reportConnectionStatus: (status: { state: string; detail?: string }) => {
    ipcRenderer.send('pet:report-connection-status', status);
  },
  getConnectionStatus: (): Promise<{ state: string; detail?: string }> =>
    ipcRenderer.invoke('pet:get-connection-status'),
  onConnectionStatusChanged: (cb: (status: { state: string; detail?: string }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      status: { state: string; detail?: string }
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
    protocol?: string;
    user?: string;
  }) => {
    ipcRenderer.send('moss:connect', options);
  },
  mossSendJson: (payload: Record<string, unknown>) => {
    ipcRenderer.send('moss:send-json', payload);
  },
  mossSendBinary: (bytes: Uint8Array) => {
    ipcRenderer.send('moss:send-binary', bytes);
  },
  mossDisconnect: () => {
    ipcRenderer.send('moss:disconnect');
  },

  // Listeners
  onMossOpen: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('moss:open', handler);
    return () => ipcRenderer.removeListener('moss:open', handler);
  },
  onMossJson: (cb: (msg: Record<string, unknown>) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, msg: Record<string, unknown>) => cb(msg);
    ipcRenderer.on('moss:json', handler);
    return () => ipcRenderer.removeListener('moss:json', handler);
  },
  onMossBinary: (cb: (bytes: Uint8Array) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, bytes: Uint8Array) => cb(bytes);
    ipcRenderer.on('moss:binary', handler);
    return () => ipcRenderer.removeListener('moss:binary', handler);
  },
  onMossClose: (cb: (info: { code: number; reason: string }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      info: { code: number; reason: string }
    ) => cb(info);
    ipcRenderer.on('moss:close', handler);
    return () => ipcRenderer.removeListener('moss:close', handler);
  },
  onMossError: (cb: (message: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, message: string) => cb(message);
    ipcRenderer.on('moss:error', handler);
    return () => ipcRenderer.removeListener('moss:error', handler);
  },
};

contextBridge.exposeInMainWorld('mosspuff', api);

export type MossPuffApi = typeof api;

export type PetExpression =
  // Core & Voice (8)
  | 'neutral'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'curious'
  | 'sleeping'
  | 'wake_spark'
  | 'interrupted'
  // Joy & Affection (7)
  | 'happy_squint'
  | 'laughing'
  | 'wink'
  | 'love_eyes'
  | 'shy_blush'
  | 'starry_eyed'
  | 'smug_proud'
  // Moods & Dramatic (8)
  | 'pouty'
  | 'sad_droop'
  | 'teary_cry'
  | 'angry_glare'
  | 'speechless'
  | 'side_eye'
  | 'shocked'
  | 'dizzy_spiral'
  // Daily & Vision (4)
  | 'watching'
  | 'aha_eureka'
  | 'sleepy_drowsy'
  | 'mischievous'
  // Agent & Status (3)
  | 'coding_terminal'
  | 'task_verified'
  | 'task_warning';

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'paused'
  | 'error';

export type ProviderProtocol = 'moss-live' | 'openai-realtime' | 'custom-ws';

export interface ApiProviderProfile {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface StoredConfig {
  providers: ApiProviderProfile[];
  activeProviderId: string;
  apiKey: string;
  model: string;
  voiceId: string;
  themeId: string;
  characterMode: 'devil' | 'angel' | 'classic';
  bodyStyle: 'fluff' | 'smooth';
  petScale: number;
  scenarioPreset: 'eager' | 'normal' | 'cautious';
  scenarioDescription: string;
  personaName: string;
  personaPrompt: string;
  instructions: string;
  replyLanguage: string;
  idleTimeoutS: number;
  wakePolicy: 'speech' | 'speech_and_vision' | 'none';
  showSubtitles: boolean;
  alwaysOnTop: boolean;
  windowX?: number;
  windowY?: number;
}

export interface VoiceInfo {
  id: string;
  name: string;
}

export interface ScreenSourceInfo {
  id: string;
  name: string;
}

export interface MossPuffApi {
  setIgnoreMouseEvents: (ignore: boolean) => void;
  setTopInteractive: (active: boolean) => void;
  startWindowDrag: () => void;
  moveWindowDrag: () => void;
  endWindowDrag: () => void;
  setZoomFactor: (factor: number) => void;
  stepPetScale: (delta: number) => Promise<number>;
  notifyRendererReady: () => void;
  setAlwaysOnTop: (flag: boolean) => void;
  getCursorScreenPoint: () => Promise<{ x: number; y: number }>;
  getWindowBounds: () => Promise<{ x: number; y: number; width: number; height: number }>;
  minimizeToTray: () => void;
  quitApp: () => void;
  openExternal: (url: string) => void;

  // Separate side settings window
  toggleSettingsWindow: () => void;
  closeSettingsWindow: () => void;
  onSettingsOpenChange: (cb: (open: boolean) => void) => () => void;

  // Live config & preview expression sync across pet + settings windows
  loadConfig: () => Promise<StoredConfig>;
  saveConfig: (patch: Partial<StoredConfig>) => Promise<StoredConfig>;
  onConfigChanged: (cb: (config: StoredConfig) => void) => () => void;
  setPreviewExpression: (expr: PetExpression | null) => void;
  onPreviewExpressionChanged: (cb: (expr: PetExpression | null) => void) => () => void;

  // Cross-window connection controls & status sync (Settings <-> Pet <-> Tray)
  requestConnect: () => void;
  requestDisconnect: () => void;
  onConnectCommand: (cb: (action: 'connect' | 'disconnect') => void) => () => void;
  reportConnectionStatus: (status: { state: ConnectionState; detail?: string }) => void;
  getConnectionStatus: () => Promise<{ state: ConnectionState; detail?: string }>;
  onConnectionStatusChanged: (
    cb: (status: { state: ConnectionState; detail?: string }) => void
  ) => () => void;
  reportMicLevel: (level: number) => void;
  onMicLevelChanged: (cb: (level: number) => void) => () => void;
  onSecondInstanceWake: (cb: () => void) => () => void;

  // Screen capture sources
  getScreenSources: () => Promise<ScreenSourceInfo[]>;
  setPreferredScreenSource: (sourceId: string) => Promise<void>;

  fetchVoices: (
    apiKey: string,
    baseUrl?: string
  ) => Promise<{ ok: boolean; voices: VoiceInfo[]; error?: string }>;

  mossConnect: (options: {
    apiKey: string;
    baseUrl?: string;
    model?: string;
    protocol?: ProviderProtocol;
    user?: string;
  }) => void;
  mossSendJson: (payload: Record<string, unknown>) => void;
  mossSendBinary: (bytes: Uint8Array) => void;
  mossDisconnect: () => void;

  onMossOpen: (cb: () => void) => () => void;
  onMossJson: (cb: (msg: Record<string, unknown>) => void) => () => void;
  onMossBinary: (cb: (bytes: Uint8Array) => void) => () => void;
  onMossClose: (cb: (info: { code: number; reason: string }) => void) => () => void;
  onMossError: (cb: (message: string) => void) => () => void;
}

declare global {
  interface Window {
    mosspuff: MossPuffApi;
  }
}

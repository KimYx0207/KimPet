export type PetExpression =
  // Voice interaction (8)
  | 'idle'
  | 'listen'
  | 'ponder'
  | 'talk'
  | 'wonder'
  | 'nap'
  | 'awake'
  | 'barge_in'
  // Cheer & affection (7)
  | 'beam'
  | 'giggle'
  | 'blink_wink'
  | 'adore'
  | 'blush'
  | 'sparkle'
  | 'smirk'
  // Reactions (8)
  | 'sulk'
  | 'down'
  | 'sob'
  | 'grumpy'
  | 'blank'
  | 'peek_side'
  | 'startled'
  | 'dizzy'
  // Desktop daily (4)
  | 'screen_watch'
  | 'idea'
  | 'doze'
  | 'tease'
  // Status feedback (3)
  | 'working'
  | 'done_ok'
  | 'alert';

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
  mossMemory?: {
    enabled: boolean;
    userId: string;
    baseUrl: string;
  };
}

export interface StoredConfig {
  providers: ApiProviderProfile[];
  activeProviderId: string;
  apiKey: string;
  model: string;
  voiceId: string;
  themeId: string;
  characterMode: 'devil' | 'angel' | 'classic' | 'custom';
  customAvatarFile?: string;
  customAvatarShape?: 'auto' | 'circle';
  bodyStyle: 'fluff' | 'smooth';
  petScale: number;
  scenarioPreset: 'eager' | 'normal' | 'cautious';
  scenarioDescription: string;
  personaName: string;
  personaPrompt: string;
  instructions: string;
  replyLanguage: string;
  idleTimeoutS: number;
  interruptOnSpeech: boolean;
  wakePolicy: 'speech' | 'speech_and_vision' | 'none';
  showSubtitles: boolean;
  alwaysOnTop: boolean;
  autoLaunch: boolean;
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

export interface AppUpdateStatus {
  phase: 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error' | 'unsupported';
  currentVersion: string;
  latestVersion?: string;
  mode: 'windows-installer' | 'windows-portable' | 'macos' | 'unsupported' | 'development';
  canInstall: boolean;
  progress?: number;
  message: string;
  releaseUrl?: string;
  downloadUrl?: string;
  background?: boolean;
}

export interface MossPuffApi {
  setIgnoreMouseEvents: (ignore: boolean) => void;
  setTopInteractive: (active: boolean) => void;
  setQuickExprInteractive: (open: boolean) => void;
  startWindowDrag: () => void;
  moveWindowDrag: () => void;
  endWindowDrag: () => void;
  stepPetScale: (delta: number) => Promise<number>;
  notifyRendererReady: () => void;
  getCursorScreenPoint: () => Promise<{ x: number; y: number }>;
  getWindowBounds: () => Promise<{ x: number; y: number; width: number; height: number }>;
  minimizeToTray: () => void;
  quitApp: () => void;
  openExternal: (url: string) => void;
  showPetContextMenu: () => void;
  getWindowVisibility: () => Promise<boolean>;
  onWindowVisibilityChanged: (cb: (visible: boolean) => void) => () => void;
  getUpdateStatus: () => Promise<AppUpdateStatus>;
  checkForUpdates: () => Promise<AppUpdateStatus>;
  downloadUpdate: () => Promise<AppUpdateStatus>;
  installUpdate: () => Promise<AppUpdateStatus>;
  onUpdateStatusChanged: (cb: (status: AppUpdateStatus) => void) => () => void;

  // Separate side settings window
  toggleSettingsWindow: () => void;
  closeSettingsWindow: () => void;
  onSettingsOpenChange: (cb: (open: boolean) => void) => () => void;

  // Live config & preview expression sync across pet + settings windows
  loadConfig: () => Promise<StoredConfig>;
  saveConfig: (patch: Partial<StoredConfig>) => Promise<StoredConfig>;
  onConfigChanged: (cb: (config: StoredConfig) => void) => () => void;
  pickCustomAvatar: () => Promise<{
    ok: boolean;
    canceled?: boolean;
    fileName?: string;
    dataUrl?: string;
    error?: string;
  }>;
  loadCustomAvatar: () => Promise<{ fileName: string; dataUrl: string | null }>;
  clearCustomAvatar: () => Promise<{ ok: boolean }>;
  onCustomAvatarChanged: (cb: (dataUrl: string | null) => void) => () => void;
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

import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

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
  // Multi-provider API profiles
  providers: ApiProviderProfile[];
  activeProviderId: string;
  // Legacy mirrors kept in sync with active provider for backward compatibility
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
  wakePolicy: 'speech' | 'speech_and_vision' | 'none';
  showSubtitles: boolean;
  alwaysOnTop: boolean;
  autoLaunch: boolean;
  windowX?: number;
  windowY?: number;
}

export function createDefaultProviders(initialMossKey = ''): ApiProviderProfile[] {
  return [
    {
      id: 'moss-live-default',
      name: 'MOSS-Live',
      protocol: 'moss-live',
      baseUrl: 'wss://api.mosi.cn/v1/realtime',
      apiKey: initialMossKey,
      model: 'moss-live-1.1',
    },
    {
      id: 'openai-realtime-default',
      name: 'OpenAI Realtime',
      protocol: 'openai-realtime',
      baseUrl: 'wss://api.openai.com/v1/realtime',
      apiKey: '',
      model: 'gpt-4o-realtime-preview',
    },
  ];
}

export const DEFAULT_CONFIG: StoredConfig = {
  providers: createDefaultProviders(process.env.MOSS_API_KEY ?? ''),
  activeProviderId: 'moss-live-default',
  apiKey: process.env.MOSS_API_KEY ?? '',
  model: 'moss-live-1.1',
  voiceId: '6c3152b1-1d4f-4e49-ade3-09f447712fec',
  themeId: 'obsidian-fluff',
  characterMode: 'devil',
  customAvatarFile: '',
  customAvatarShape: 'auto',
  bodyStyle: 'fluff',
  petScale: 0.78,
  scenarioPreset: 'normal',
  scenarioDescription: '个人书桌日常对话',
  personaName: 'Mochi',
  personaPrompt:
    '你是一只住在用户电脑桌面上的毛茸茸小毛球桌宠，名字叫 Mochi（毛球）。你说话活泼可爱、自然口语化、简短有灵气，像真正的陪伴搭档，不念稿子，不用机械客服语气。',
  instructions:
    '每次回复尽量简洁自然（1到3句话为主），像朋友聊天一样。当情绪有明显变化时，可以顺手调用 set_expression 切换你的眼神表情。如果开启了摄像头或屏幕共享，看到有趣或值得提醒的画面时可以自然主动搭话。',
  replyLanguage: 'zh',
  idleTimeoutS: 20,
  wakePolicy: 'speech_and_vision',
  showSubtitles: true,
  alwaysOnTop: true,
  autoLaunch: true,
};

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'mosspuff-config.json');
}

function readEnvMossKey(): string {
  let envKey = process.env.MOSS_API_KEY ?? '';
  if (!envKey) {
    const envPath = path.join(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      try {
        const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
        for (const line of lines) {
          const m = line.match(/^\s*MOSS_API_KEY\s*=\s*(.+?)\s*$/);
          if (m) {
            envKey = m[1].replace(/^['"]|['"]$/g, '').trim();
            break;
          }
        }
      } catch {
        // ignore unreadable .env
      }
    }
  }
  return envKey;
}

export function getActiveProvider(cfg: StoredConfig): ApiProviderProfile {
  const found = cfg.providers.find((p) => p.id === cfg.activeProviderId);
  return found ?? cfg.providers[0] ?? createDefaultProviders(cfg.apiKey)[0];
}

export function loadConfig(): StoredConfig {
  const configPath = getConfigPath();
  let fileData: Partial<StoredConfig> = {};
  if (fs.existsSync(configPath)) {
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      fileData = JSON.parse(raw) as Partial<StoredConfig>;
    } catch {
      fileData = {};
    }
  }

  const envKey = readEnvMossKey();
  const legacyKey = fileData.apiKey || envKey || '';

  let providers: ApiProviderProfile[];
  if (Array.isArray(fileData.providers) && fileData.providers.length > 0) {
    providers = fileData.providers;
  } else {
    providers = createDefaultProviders(legacyKey);
    if (fileData.model) {
      providers[0].model = fileData.model;
    }
  }

  const activeProviderId =
    fileData.activeProviderId && providers.some((p) => p.id === fileData.activeProviderId)
      ? fileData.activeProviderId
      : providers[0].id;

  const active = providers.find((p) => p.id === activeProviderId) ?? providers[0];

  // One-time cleanup for legacy saved configs that still carried the old MossPuff persona name
  let personaName = fileData.personaName ?? DEFAULT_CONFIG.personaName;
  let personaPrompt = fileData.personaPrompt ?? DEFAULT_CONFIG.personaPrompt;
  let migratedLegacyPersona = false;
  if (typeof personaPrompt === 'string' && /MossPuff/i.test(personaPrompt)) {
    personaPrompt = personaPrompt
      .replace(/名字叫毛球[（(]MossPuff[）)]/gi, '名字叫 Mochi（毛球）')
      .replace(/MossPuff/gi, 'Mochi');
    if (personaName === '毛球') {
      personaName = 'Mochi';
    }
    migratedLegacyPersona = true;
  }

  const merged: StoredConfig = {
    ...DEFAULT_CONFIG,
    ...fileData,
    providers,
    activeProviderId,
    apiKey: active.apiKey || legacyKey,
    model: active.model || DEFAULT_CONFIG.model,
    personaName,
    personaPrompt,
    autoLaunch: typeof fileData.autoLaunch === 'boolean' ? fileData.autoLaunch : true,
    petScale:
      typeof fileData.petScale === 'number' && Number.isFinite(fileData.petScale)
        ? Math.max(0.5, Math.min(1.4, fileData.petScale))
        : DEFAULT_CONFIG.petScale,
  };

  if (migratedLegacyPersona && fs.existsSync(configPath)) {
    try {
      fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf-8');
    } catch {
      // ignore if config file is temporarily read-only
    }
  }

  return merged;
}

export function saveConfig(patch: Partial<StoredConfig>): StoredConfig {
  const current = loadConfig();
  const next: StoredConfig = { ...current, ...patch };

  if (!Array.isArray(next.providers) || next.providers.length === 0) {
    next.providers = createDefaultProviders(next.apiKey);
  }
  if (!next.providers.some((p) => p.id === next.activeProviderId)) {
    next.activeProviderId = next.providers[0].id;
  }

  const active = getActiveProvider(next);
  next.apiKey = active.apiKey;
  next.model = active.model;

  const configPath = getConfigPath();
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

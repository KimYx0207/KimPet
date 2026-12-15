import type { ApiProviderProfile, StoredConfig } from './contracts';
import { PROVIDER_DEFINITIONS, createDefaultProviders } from './providers';
export type { ApiProviderProfile, ProviderProtocol, StoredConfig } from './contracts';
export { createDefaultProviders } from './providers';

export const PET_SCALE = { min: 0.5, max: 1.4, default: 0.78 } as const;

export const DEFAULT_CONFIG: StoredConfig = {
  providers: createDefaultProviders(),
  activeProviderId: 'moss-live-default',
  apiKey: '',
  model: PROVIDER_DEFINITIONS['moss-live'].defaultModel,
  voiceId: PROVIDER_DEFINITIONS['moss-live'].defaultVoiceId,
  themeId: 'obsidian-fluff',
  characterMode: 'devil',
  customAvatarFile: '',
  customAvatarShape: 'auto',
  bodyStyle: 'fluff',
  petScale: PET_SCALE.default,
  scenarioPreset: 'normal',
  scenarioDescription: '个人书桌日常对话',
  personaName: 'Mochi',
  personaPrompt:
    '你是一只住在用户电脑桌面上的毛茸茸小毛球桌宠，名字叫 Mochi（毛球）。你说话活泼可爱、自然口语化、简短有灵气，像真正的陪伴搭档，不念稿子，不用机械客服语气。',
  instructions:
    '每次回复尽量简洁自然（1到3句话为主），像朋友聊天一样。当情绪有明显变化时，可以顺手调用 set_expression 切换你的眼神表情。如果开启了摄像头或屏幕共享，看到有趣或值得提醒的画面时可以自然主动搭话。',
  replyLanguage: 'zh',
  idleTimeoutS: 20,
  interruptOnSpeech: true,
  wakePolicy: 'speech_and_vision',
  showSubtitles: true,
  alwaysOnTop: true,
  autoLaunch: true,
};


export function normalizePetScale(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(PET_SCALE.min, Math.min(PET_SCALE.max, value)) * 100) / 100
    : PET_SCALE.default;
}

export function createDefaultConfig(initialMossKey = ''): StoredConfig {
  return { ...DEFAULT_CONFIG, providers: createDefaultProviders(initialMossKey), apiKey: initialMossKey };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function choice<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return values.includes(value as T) ? value as T : fallback;
}

// A manually supplied user would override the local identity in the WebSocket proxy.
export function mossMemoryIssue(baseUrl: string): string {
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== 'wss:' && url.protocol !== 'https:') throw new Error();
    if (url.searchParams.has('user')) return '请先移除 Base URL 中的 user 参数，以免混用记忆身份。';
    return '';
  } catch {
    return '长期记忆需要有效的 wss:// 或 https:// 接口地址。';
  }
}

export function normalizeConfig(input: unknown, envMossKey = ''): StoredConfig {
  const data = record(input);
  const defaults = createDefaultConfig();
  const legacyKey = text(data.apiKey, '') || envMossKey;
  const seen = new Set<string>();
  const providers: ApiProviderProfile[] = [];
  if (Array.isArray(data.providers)) for (const value of data.providers) {
    const item = record(value);
    if (typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id)) continue;
    if (typeof item.protocol !== 'string' || !Object.hasOwn(PROVIDER_DEFINITIONS, item.protocol)) continue;
    const protocol = item.protocol as ApiProviderProfile['protocol'];
    const definition = PROVIDER_DEFINITIONS[protocol];
    seen.add(item.id);
    const provider: ApiProviderProfile = { id: item.id, name: text(item.name, definition.name), protocol,
      baseUrl: text(item.baseUrl, definition.defaultBaseUrl), apiKey: text(item.apiKey, ''),
      model: text(item.model, definition.defaultModel) };
    const memory = record(item.mossMemory);
    const baseUrl = provider.baseUrl.trim();
    if (protocol === 'moss-live' && memory.baseUrl === baseUrl && !mossMemoryIssue(baseUrl)
      && typeof memory.userId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(memory.userId)) {
      provider.mossMemory = { enabled: memory.enabled === true, userId: memory.userId, baseUrl };
    }
    providers.push(provider);
  }
  if (providers.length === 0) {
    providers.push(...createDefaultProviders(legacyKey));
    if (typeof data.model === 'string' && data.model) providers[0].model = data.model;
  }
  const activeProviderId = providers.some(provider => provider.id === data.activeProviderId)
    ? data.activeProviderId as string : providers[0].id;
  const active = providers.find(provider => provider.id === activeProviderId)!;
  const next = { ...defaults, providers, activeProviderId, apiKey: active.apiKey, model: active.model };
  const strings = ['voiceId', 'themeId', 'scenarioDescription', 'personaName', 'personaPrompt', 'instructions', 'replyLanguage', 'customAvatarFile'] as const;
  for (const key of strings) next[key] = text(data[key], defaults[key] ?? '');
  const booleans = ['showSubtitles', 'alwaysOnTop', 'autoLaunch', 'interruptOnSpeech'] as const;
  for (const key of booleans) next[key] = typeof data[key] === 'boolean' ? data[key] : defaults[key];
  next.characterMode = choice(data.characterMode, ['devil', 'angel', 'classic', 'custom'], defaults.characterMode);
  next.customAvatarShape = choice(data.customAvatarShape, ['auto', 'circle'] as const, 'auto');
  next.bodyStyle = choice(data.bodyStyle, ['fluff', 'smooth'], defaults.bodyStyle);
  next.scenarioPreset = choice(data.scenarioPreset, ['eager', 'normal', 'cautious'], defaults.scenarioPreset);
  next.wakePolicy = choice(data.wakePolicy, ['speech', 'speech_and_vision', 'none'], defaults.wakePolicy);
  next.petScale = normalizePetScale(data.petScale);
  next.idleTimeoutS = typeof data.idleTimeoutS === 'number' && Number.isFinite(data.idleTimeoutS) && data.idleTimeoutS >= 0
    ? Math.min(3600, Math.round(data.idleTimeoutS)) : defaults.idleTimeoutS;
  for (const key of ['windowX', 'windowY'] as const) {
    if (typeof data[key] === 'number' && Number.isFinite(data[key])) next[key] = Math.round(data[key]);
  }
  // Preserve the bounded legacy persona migration without mutating arbitrary user text.
  if (/MossPuff/i.test(next.personaPrompt)) {
    next.personaPrompt = next.personaPrompt.replace(/名字叫毛球[（(]MossPuff[）)]/gi, '名字叫 Mochi（毛球）').replace(/MossPuff/gi, 'Mochi');
    if (next.personaName === '毛球') next.personaName = 'Mochi';
  }
  return next;
}

export function getActiveProvider(config: StoredConfig): ApiProviderProfile {
  return config.providers.find(provider => provider.id === config.activeProviderId)
    ?? config.providers[0] ?? createDefaultProviders()[0];
}

import type { ApiProviderProfile, ProviderProtocol } from './contracts';

export interface ProviderDefinition {
  name: string;
  defaultBaseUrl: string;
  defaultModel: string;
  defaultVoiceId: string;
  inputSampleRate: number;
  outputSampleRate: number;
  supportsVideo: boolean;
  supportsVoiceCatalog: boolean;
  supportsLiveVoiceChange: boolean;
}

// Protocol requirements and product defaults have one authority. User profiles
// may override endpoint/model/key without changing the wire-format contracts.
const MOSS_DEFAULTS: ProviderDefinition = {
  name: 'MOSS-Live', defaultBaseUrl: 'wss://api.mosi.cn/v1/realtime', defaultModel: 'moss-live-1.1',
  defaultVoiceId: '6c3152b1-1d4f-4e49-ade3-09f447712fec', inputSampleRate: 16000, outputSampleRate: 48000,
  supportsVideo: true, supportsVoiceCatalog: true, supportsLiveVoiceChange: true,
};

export const PROVIDER_DEFINITIONS: Record<ProviderProtocol, ProviderDefinition> = {
  'moss-live': MOSS_DEFAULTS,
  'openai-realtime': {
    name: 'OpenAI Realtime', defaultBaseUrl: 'wss://api.openai.com/v1/realtime', defaultModel: 'gpt-realtime-2.1',
    defaultVoiceId: 'alloy', inputSampleRate: 24000, outputSampleRate: 24000,
    supportsVideo: false, supportsVoiceCatalog: false, supportsLiveVoiceChange: false,
  },
  'custom-ws': {
    ...MOSS_DEFAULTS, name: '自定义 MOSS 兼容接口',
  },
};

export function createDefaultProviders(initialMossKey = ''): ApiProviderProfile[] {
  return (['moss-live', 'openai-realtime'] as const).map(protocol => {
    const defaults = PROVIDER_DEFINITIONS[protocol];
    return { id: `${protocol}-default`, name: defaults.name, protocol,
      baseUrl: defaults.defaultBaseUrl, model: defaults.defaultModel,
      apiKey: protocol === 'moss-live' ? initialMossKey : '' };
  });
}

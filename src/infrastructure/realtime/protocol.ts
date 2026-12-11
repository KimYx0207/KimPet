import type { StoredConfig } from '../../../shared/config';
import { PROVIDER_DEFINITIONS } from '../../../shared/providers';

// This is the model's established tool vocabulary, which intentionally excludes
// UI-controlled status expressions such as speaking, listening and screen use.
const MODEL_EXPRESSIONS = [
  'idle', 'wonder', 'beam', 'giggle', 'blink_wink', 'adore', 'blush', 'sparkle', 'smirk',
  'sulk', 'down', 'sob', 'grumpy', 'blank', 'peek_side', 'startled', 'dizzy', 'idea', 'doze', 'tease', 'done_ok',
] as const;

export type OpenAISessionSchema = 'ga' | 'beta';

export function detectOpenAISchema(session: Record<string, unknown>): OpenAISessionSchema {
  return session.type === 'realtime' || 'audio' in session || 'output_modalities' in session ? 'ga' : 'beta';
}

export function buildOpenAISessionUpdate(config: StoredConfig, schema: OpenAISessionSchema, initial = false): Record<string, unknown> {
  const instructions = `${config.personaPrompt || ''}\n${config.instructions || ''}`.trim();
  const session: Record<string, unknown> = { instructions };
  if (schema === 'ga') session.type = 'realtime';
  if (initial) {
    const provider = PROVIDER_DEFINITIONS['openai-realtime'];
    // MOSS voice IDs are UUIDs and are not OpenAI voices. Use the protocol's
    // default; UI capabilities do not advertise live voice changes for OpenAI.
    if (schema === 'ga') {
      session.output_modalities = ['audio'];
      session.audio = {
        input: { format: { type: 'audio/pcm', rate: provider.inputSampleRate }, turn_detection: { type: 'server_vad' } },
        output: { format: { type: 'audio/pcm', rate: provider.outputSampleRate }, voice: provider.defaultVoiceId },
      };
    } else {
      Object.assign(session, {
        modalities: ['text', 'audio'], input_audio_format: 'pcm16', output_audio_format: 'pcm16',
        turn_detection: { type: 'server_vad' }, voice: provider.defaultVoiceId,
      });
    }
  }
  return { type: 'session.update', session };
}

export function buildMossSessionUpdate(config: StoredConfig): Record<string, unknown> {
  const idleTimeout = config.idleTimeoutS >= 5 ? Math.min(60, Math.round(config.idleTimeoutS)) : 0;
  return {
    action: 'session.update',
    session: {
      reply_language: config.replyLanguage || 'zh',
      persona: { name: config.personaName || 'Mochi', prompt: config.personaPrompt || '' },
      instructions: config.instructions || '',
      scenario: { preset: config.scenarioPreset || 'normal', description: config.scenarioDescription || '' },
      idle_timeout_s: idleTimeout,
      wake_policy: { type: idleTimeout > 0 ? config.wakePolicy || 'speech_and_vision' : 'none' },
      tools: [{
        type: 'function', name: 'set_expression',
        description: '切换桌面毛球的面部表情，在开心、惊讶、害羞、委屈、生气、得意、坏笑、思考、好奇等情绪变化时主动调用。',
        parameters: {
          type: 'object', properties: {
            expression: { type: 'string', enum: MODEL_EXPRESSIONS },
          }, required: ['expression'],
        }, execution_mode: 'sync',
      }],
    },
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

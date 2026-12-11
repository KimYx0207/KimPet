import type {
  ApiProviderProfile,
  ConnectionState,
  PetExpression,
  ProviderProtocol,
  StoredConfig,
} from '../types/electron';
import { isValidExpression } from '../config/expressions';
import { RealtimeAudioPlayer, type AudioChunkMeta } from './audioPlayer';
import { MossVideoStreamer, type NegotiatedVideoParams } from './videoStreamer';

function resolveActiveProvider(config: StoredConfig): ApiProviderProfile {
  const list = config.providers ?? [];
  const found = list.find((p) => p.id === config.activeProviderId) ?? list[0];
  if (found) return found;
  return {
    id: 'moss-live-default',
    name: 'MOSS-Live',
    protocol: 'moss-live',
    baseUrl: 'wss://api.mosi.cn/v1/realtime',
    apiKey: config.apiKey || '',
    model: config.model || 'moss-live-1.1',
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export interface TranscriptState {
  userText: string;
  assistantText: string;
  interrupted: boolean;
}

export interface MossLiveCallbacks {
  onConnectionChange: (state: ConnectionState, detail?: string) => void;
  onTranscriptChange: (transcript: TranscriptState) => void;
  onAudioLevel: (level: number) => void;
  onMicLevel: (level: number) => void;
  onUserSpeechChange: (speaking: boolean) => void;
  onAssistantSpeakingChange: (speaking: boolean) => void;
  onInterrupted: () => void;
  onToolActivity: (active: boolean) => void;
  onModelExpression: (expression: PetExpression) => void;
  onVideoStateChange: (source: 'camera' | 'screen', active: boolean) => void;
  onError: (message: string) => void;
}

// Inline AudioWorklet processor so it works reliably under Electron file:// protocol
const INLINE_WORKLET_CODE = `
class Pcm16kCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.ratio = sampleRate / this.targetRate;
    this.fracIndex = 0;
    this.outBuffer = new Int16Array(320);
    this.outPos = 0;
    this.muted = false;
    this.port.onmessage = (event) => {
      if (event.data && typeof event.data.muted === 'boolean') {
        this.muted = event.data.muted;
      }
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;
    const channel = input[0];
    const len = channel.length;
    while (this.fracIndex < len) {
      const idx = Math.floor(this.fracIndex);
      const frac = this.fracIndex - idx;
      const s0 = channel[idx];
      const s1 = idx + 1 < len ? channel[idx + 1] : s0;
      const sample = this.muted ? 0 : s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.outBuffer[this.outPos++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      if (this.outPos >= this.outBuffer.length) {
        const copy = new Int16Array(this.outBuffer);
        this.port.postMessage(copy.buffer, [copy.buffer]);
        this.outPos = 0;
      }
      this.fracIndex += this.ratio;
    }
    this.fracIndex -= len;
    return true;
  }
}
registerProcessor('pcm-16k-capture', Pcm16kCaptureProcessor);
`;

export class MossLiveClient {
  private readonly callbacks: MossLiveCallbacks;
  private readonly player: RealtimeAudioPlayer;

  private unsubs: Array<() => void> = [];
  private pingTimer: number | null = null;

  private config: StoredConfig | null = null;
  private activeProtocol: ProviderProtocol = 'moss-live';
  private sessionId: string | null = null;
  private connectionState: ConnectionState = 'disconnected';
  private taggedModeEnabled = false;
  private negotiatedVideo: NegotiatedVideoParams | null = null;
  private mediaConfigureRetried = false;

  // Mic capture
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private micWorklet: AudioWorkletNode | null = null;
  private micFallbackNode: ScriptProcessorNode | null = null;
  private micStarted = false;
  private micGeneration = 0;
  private micMuted = false;
  private uploadedSamples16k = 0n;
  private lastMicLevelReportAt = 0;

  // Video streamers
  private cameraStreamer: MossVideoStreamer | null = null;
  private screenStreamer: MossVideoStreamer | null = null;
  private cameraPending = false;
  private screenPending = false;

  // Transcript tracking
  private userText = '';
  private assistantText = '';
  private interrupted = false;
  private activeRunId: string | null = null;
  private handledToolCallIds = new Set<string>();
  private pendingToolCallIds = new Set<string>();

  constructor(callbacks: MossLiveCallbacks) {
    this.callbacks = callbacks;
    this.player = new RealtimeAudioPlayer({
      onChunkCompleted: (meta) => {
        window.mosspuff.mossSendJson({
          action: 'playback.chunk.completed',
          run_id: meta.run_id,
          turn_id: meta.turn_id,
          chunk_id: meta.chunk_id,
        });
      },
      onResponseCompleted: (runId, turnId) => {
        window.mosspuff.mossSendJson({
          action: 'playback.completed',
          run_id: runId,
          turn_id: turnId,
        });
        if (this.activeRunId === runId) {
          this.activeRunId = null;
          this.callbacks.onAssistantSpeakingChange(false);
        }
      },
      onPlaybackStopped: (runId, turnId, playedAudioMs) => {
        window.mosspuff.mossSendJson({
          action: 'playback.stopped',
          run_id: runId,
          turn_id: turnId,
          played_audio_ms: playedAudioMs,
          reason: 'interrupted',
        });
      },
      onAudioLevel: (level) => {
        this.callbacks.onAudioLevel(level);
      },
    });
  }

  public getState(): ConnectionState {
    return this.connectionState;
  }

  public getSessionId(): string | null {
    return this.sessionId;
  }

  public isCameraActive(): boolean {
    return this.cameraStreamer?.isRunning() ?? false;
  }

  public isScreenActive(): boolean {
    return this.screenStreamer?.isRunning() ?? false;
  }

  public async connect(config: StoredConfig): Promise<void> {
    const provider = resolveActiveProvider(config);
    const key = (provider.apiKey || config.apiKey || '').trim();
    if (!key) {
      this.callbacks.onError(`请先填写「${provider.name}」的 API Key`);
      return;
    }

    await this.disconnect();
    this.config = config;
    this.activeProtocol = provider.protocol || 'moss-live';
    this.sessionId = null;
    this.taggedModeEnabled = false;
    this.negotiatedVideo = null;
    this.mediaConfigureRetried = false;
    this.micStarted = false;
    this.uploadedSamples16k = 0n;
    this.userText = '';
    this.assistantText = '';
    this.interrupted = false;
    this.handledToolCallIds.clear();
    this.pendingToolCallIds.clear();
    this.emitTranscript();

    await this.player.init();
    this.bindIpcListeners();
    this.setState('connecting', `正在连接 ${provider.name}…`);

    window.mosspuff.mossConnect({
      apiKey: key,
      baseUrl: provider.baseUrl,
      model: provider.model || config.model || 'moss-live-1.1',
      protocol: this.activeProtocol,
    });
  }

  public async disconnect(): Promise<void> {
    this.stopPing();
    this.stopCamera();
    this.stopScreen();
    this.stopMic();
    this.player.stopAll();
    this.callbacks.onAssistantSpeakingChange(false);
    this.callbacks.onUserSpeechChange(false);
    this.callbacks.onToolActivity(false);
    this.callbacks.onMicLevel(0);

    if (this.connectionState !== 'disconnected') {
      window.mosspuff.mossDisconnect();
    }
    this.unbindIpcListeners();
    this.sessionId = null;
    this.activeRunId = null;
    this.micStarted = false;
    this.setState('disconnected');
  }

  public setMicMuted(muted: boolean): void {
    this.micMuted = muted;
    this.micWorklet?.port.postMessage({ muted });
    if (muted) {
      this.callbacks.onMicLevel(0);
    }
  }

  public updateSessionLive(patchConfig: StoredConfig): void {
    this.config = patchConfig;
    if (this.connectionState !== 'connected' && this.connectionState !== 'paused') {
      return;
    }
    if (patchConfig.voiceId) {
      window.mosspuff.mossSendJson({
        action: 'change_voice',
        voice_name: patchConfig.voiceId,
      });
    }
    this.sendSessionUpdate(patchConfig);
  }

  public async toggleCamera(): Promise<boolean> {
    if (this.cameraPending) {
      return this.isCameraActive();
    }
    if (this.isCameraActive()) {
      this.stopCamera();
      return false;
    }
    if (this.connectionState !== 'connected' && this.connectionState !== 'paused') {
      this.callbacks.onError('请先连接实时语音后再开启摄像头');
      return false;
    }
    if (!this.negotiatedVideo) {
      this.callbacks.onError('当前接口未协商视频流通道，暂不支持开启摄像头');
      return false;
    }

    this.cameraPending = true;
    const streamer = new MossVideoStreamer({
      source: 'camera',
      getSampleCount16k: () => this.uploadedSamples16k,
      onPacket: (pkt) => window.mosspuff.mossSendBinary(pkt),
      onEnded: () => {
        if (this.cameraStreamer !== streamer) return;
        this.cameraStreamer = null;
        this.cameraPending = false;
        window.mosspuff.mossSendJson({
          action: 'video.state',
          source: 'camera',
          enabled: false,
        });
        this.callbacks.onVideoStateChange('camera', false);
      },
    });
    this.cameraStreamer = streamer;

    try {
      await streamer.start(this.negotiatedVideo);
      if (this.cameraStreamer !== streamer) {
        streamer.stop();
        return false;
      }
      window.mosspuff.mossSendJson({
        action: 'video.state',
        source: 'camera',
        enabled: true,
      });
      this.callbacks.onVideoStateChange('camera', true);
      return true;
    } catch (err) {
      if (this.cameraStreamer !== streamer) {
        streamer.stop();
        return false;
      }
      this.stopCamera();
      this.callbacks.onError(
        `开启摄像头失败: ${err instanceof Error ? err.message : String(err)}`
      );
      return false;
    } finally {
      if (this.cameraStreamer === streamer) this.cameraPending = false;
    }
  }

  public async toggleScreen(): Promise<boolean> {
    if (this.screenPending) {
      return this.isScreenActive();
    }
    if (this.isScreenActive()) {
      this.stopScreen();
      return false;
    }
    if (this.connectionState !== 'connected' && this.connectionState !== 'paused') {
      this.callbacks.onError('请先连接实时语音后再开启屏幕共享');
      return false;
    }
    if (!this.negotiatedVideo) {
      this.callbacks.onError('当前接口未协商视频流通道，暂不支持共享屏幕');
      return false;
    }

    this.screenPending = true;
    const streamer = new MossVideoStreamer({
      source: 'screen',
      getSampleCount16k: () => this.uploadedSamples16k,
      onPacket: (pkt) => window.mosspuff.mossSendBinary(pkt),
      onEnded: () => {
        if (this.screenStreamer !== streamer) return;
        this.screenStreamer = null;
        this.screenPending = false;
        window.mosspuff.mossSendJson({
          action: 'video.state',
          source: 'screen',
          enabled: false,
        });
        this.callbacks.onVideoStateChange('screen', false);
      },
    });
    this.screenStreamer = streamer;

    try {
      await streamer.start(this.negotiatedVideo);
      if (this.screenStreamer !== streamer) {
        streamer.stop();
        return false;
      }
      window.mosspuff.mossSendJson({
        action: 'video.state',
        source: 'screen',
        enabled: true,
      });
      this.callbacks.onVideoStateChange('screen', true);
      return true;
    } catch (err) {
      if (this.screenStreamer !== streamer) {
        streamer.stop();
        return false;
      }
      this.stopScreen();
      this.callbacks.onError(
        `开启屏幕共享失败: ${err instanceof Error ? err.message : String(err)}`
      );
      return false;
    } finally {
      if (this.screenStreamer === streamer) this.screenPending = false;
    }
  }

  public dispose(): void {
    void this.disconnect();
    this.player.dispose();
  }

  // ---------------- Internal Protocol Flow ----------------

  private bindIpcListeners(): void {
    this.unbindIpcListeners();

    this.unsubs.push(
      window.mosspuff.onMossOpen(() => {
        if (this.activeProtocol === 'openai-realtime') {
          const cfg = this.config;
          window.mosspuff.mossSendJson({
            type: 'session.update',
            session: {
              modalities: ['text', 'audio'],
              instructions: `${cfg?.personaPrompt || ''}\n${cfg?.instructions || ''}`.trim(),
              input_audio_format: 'pcm16',
              output_audio_format: 'pcm16',
              turn_detection: { type: 'server_vad' },
            },
          });
          this.setState('connected', '已连接 · 实时语音在线');
          void this.startMic();
        } else {
          window.mosspuff.mossSendJson({
            action: 'attach_session',
            session_id: null,
          });
          this.startPing();
        }
      }),

      window.mosspuff.onMossJson((msg) => {
        this.handleServerEvent(msg);
      }),

      window.mosspuff.onMossBinary((bytes) => {
        this.player.enqueuePcmBinary(bytes);
      }),

      window.mosspuff.onMossClose((info) => {
        this.stopPing();
        this.stopCamera();
        this.stopScreen();
        this.stopMic();
        this.player.stopAll();
        this.callbacks.onAssistantSpeakingChange(false);
        this.callbacks.onUserSpeechChange(false);
        this.callbacks.onMicLevel(0);
        const detail = info.reason ? `已断开 (${info.reason})` : '已断开连接';
        this.setState('disconnected', detail);
      }),

      window.mosspuff.onMossError((message) => {
        this.callbacks.onError(message);
        if (this.connectionState === 'connecting') {
          this.setState('error', message);
        }
      })
    );
  }

  private unbindIpcListeners(): void {
    for (const unsub of this.unsubs) {
      unsub();
    }
    this.unsubs = [];
  }

  private handleServerEvent(msg: Record<string, unknown>): void {
    // Handle OpenAI Realtime protocol messages (`type` field instead of `action`)
    if (this.activeProtocol === 'openai-realtime' && typeof msg.type === 'string') {
      this.handleOpenAIRealtimeEvent(msg);
      return;
    }

    const action = typeof msg.action === 'string' ? msg.action : '';
    const data = (msg.data && typeof msg.data === 'object'
      ? msg.data
      : {}) as Record<string, unknown>;

    switch (action) {
      case 'session_attached': {
        this.sessionId = String(data.session_id || '');
        const cfg = this.config;
        if (!cfg) return;

        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
        window.mosspuff.mossSendJson({
          action: 'client_context.update',
          context: { time_zone: tz },
        });

        this.taggedModeEnabled = true;
        window.mosspuff.mossSendJson({
          action: 'media.mode',
          binary_protocol: 'tagged-v1',
        });

        this.mediaConfigureRetried = false;
        window.mosspuff.mossSendJson({
          action: 'media.configure',
          profile: 'standard',
          video: {
            stream: {
              codecs: ['vp8', 'vp9', 'h264'],
              fps: 5,
              bitrate_kbps: 2000,
              max_long_side: 1920,
            },
            interval_ms: 1000,
          },
        });

        if (cfg.voiceId) {
          window.mosspuff.mossSendJson({
            action: 'change_voice',
            voice_name: cfg.voiceId,
          });
        }

        this.sendSessionUpdate(cfg);
        break;
      }

      case 'media.configured': {
        if (data.error) {
          if (!this.mediaConfigureRetried) {
            this.mediaConfigureRetried = true;
            window.mosspuff.mossSendJson({
              action: 'media.configure',
              profile: 'standard',
              video: {
                stream: {
                  codecs: ['vp8', 'vp9', 'h264'],
                  fps: 5,
                  bitrate_kbps: 1200,
                  max_long_side: 1280,
                },
                interval_ms: 1000,
              },
            });
            return;
          }
          this.callbacks.onError(`媒体协商失败: ${String(data.error)}`);
          return;
        }
        const video = data.video as Record<string, unknown> | undefined;
        const stream = video?.stream as Record<string, unknown> | undefined;
        if (stream && typeof stream.codec === 'string' && stream.codec) {
          this.negotiatedVideo = {
            codec: stream.codec,
            fps: Number(stream.fps) || 5,
            bitrate_kbps: Number(stream.bitrate_kbps) || 1200,
            max_long_side: Number(stream.max_long_side) || 1280,
            keyframe_interval_ms: Number(stream.keyframe_interval_ms) || 10000,
          };
        }
        break;
      }

      case 'session.updated': {
        if (data.error) {
          this.callbacks.onError(`会话配置失败: ${String(data.error)}`);
          return;
        }
        // CRITICAL FIX: session.paused (wait_for_speech) can arrive BEFORE session.updated.
        // Always start mic on the first valid session.updated regardless of paused vs connecting!
        if (!this.micStarted) {
          if (this.connectionState === 'connecting') {
            this.setState('connected', '已连接 · 麦克风就绪，直接说话');
          } else if (this.connectionState === 'paused') {
            this.setState('paused', '已连接（待机中 · 直接开口唤醒）');
          }
          void this.startMic();
        }
        break;
      }

      case 'session.paused': {
        this.setState('paused', '待机省电中 · 直接开口唤醒');
        break;
      }

      case 'session.resumed': {
        this.setState('connected', '已唤醒 · 全双工在线');
        break;
      }

      case 'input.speech.started': {
        this.callbacks.onUserSpeechChange(true);
        break;
      }

      case 'input.speech.stopped': {
        this.callbacks.onUserSpeechChange(false);
        break;
      }

      case 'input.transcript.updated':
      case 'input.transcript.done':
      case 'input.transcript.revised': {
        if (typeof data.text === 'string') {
          this.userText = data.text;
          this.emitTranscript();
        }
        break;
      }

      case 'response.created': {
        this.activeRunId = String(data.run_id || '');
        this.interrupted = false;
        break;
      }

      case 'output.transcript.updated':
      case 'output.transcript.done': {
        if (typeof data.text === 'string') {
          this.assistantText = data.text;
          this.emitTranscript();
        }
        break;
      }

      case 'response.audio.started': {
        this.activeRunId = String(data.run_id || '');
        this.interrupted = false;
        this.callbacks.onAssistantSpeakingChange(true);
        break;
      }

      case 'response.audio.context': {
        const meta: AudioChunkMeta = {
          run_id: String(data.run_id || ''),
          turn_id: String(data.turn_id || ''),
          chunk_id: String(data.chunk_id || ''),
          duration_ms: typeof data.duration_ms === 'number' ? data.duration_ms : undefined,
        };
        this.player.enqueueContext(meta);
        break;
      }

      case 'response.audio.done': {
        this.player.markAudioDone(String(data.run_id || ''), String(data.turn_id || ''));
        break;
      }

      case 'response.audio.stop': {
        const runId = String(data.run_id || '');
        const turnId = String(data.turn_id || '');
        this.player.stopResponse(runId, turnId);
        this.callbacks.onAssistantSpeakingChange(false);
        this.callbacks.onInterrupted();
        break;
      }

      case 'response.interrupted': {
        if (typeof data.text === 'string' && data.text) {
          this.assistantText = data.text;
        }
        this.interrupted = true;
        this.activeRunId = null;
        this.callbacks.onAssistantSpeakingChange(false);
        this.callbacks.onInterrupted();
        this.emitTranscript();
        break;
      }

      case 'response.ended': {
        if (data.status === 'aborted' && !this.assistantText) {
          this.emitTranscript();
        }
        if (this.activeRunId === String(data.run_id || '')) {
          this.callbacks.onToolActivity(false);
        }
        break;
      }

      case 'response.function_call_arguments.done': {
        const callId = String(data.call_id || '');
        const toolName = String(data.name || '');
        const rawArgs = String(data.arguments || '{}');
        if (callId && toolName === 'set_expression' && !this.handledToolCallIds.has(callId)) {
          this.handledToolCallIds.add(callId);
          let applied = 'neutral';
          try {
            const parsed = JSON.parse(rawArgs) as { expression?: string };
            if (parsed.expression && isValidExpression(parsed.expression)) {
              applied = parsed.expression;
              this.callbacks.onModelExpression(parsed.expression);
            }
          } catch {
            // ignore malformed JSON args
          }
          this.pendingToolCallIds.add(callId);
          window.mosspuff.mossSendJson({
            action: 'conversation.item.create',
            item: {
              type: 'function_call_output',
              call_id: callId,
              output: JSON.stringify({ ok: true, expression: applied }),
            },
          });
        } else {
          this.callbacks.onToolActivity(true);
        }
        break;
      }

      case 'conversation.item.created': {
        const item = (data.item as Record<string, unknown> | undefined) ?? {};
        const callId = String(item.call_id || '');
        if (callId && this.pendingToolCallIds.has(callId)) {
          this.pendingToolCallIds.delete(callId);
          window.mosspuff.mossSendJson({
            action: 'response.create',
            response: {
              call_ids: [callId],
            },
          });
        }
        break;
      }

      case 'session.delegation.updated': {
        const st = String(data.status || '');
        this.callbacks.onToolActivity(st === 'accepted' || st === 'running');
        break;
      }

      case 'error': {
        const errObj = (data.error as Record<string, unknown> | undefined) ?? {};
        const code = String(errObj.code || '');
        const errMsg = String(errObj.message || '服务端返回错误');
        this.callbacks.onError(code ? `[${code}] ${errMsg}` : errMsg);
        break;
      }

      case 'session.closed': {
        this.sessionId = null;
        break;
      }

      default:
        break;
    }
  }

  private handleOpenAIRealtimeEvent(msg: Record<string, unknown>): void {
    const type = String(msg.type || '');
    switch (type) {
      case 'input_audio_buffer.speech_started': {
        this.callbacks.onUserSpeechChange(true);
        this.player.stopAll();
        this.callbacks.onAssistantSpeakingChange(false);
        this.callbacks.onInterrupted();
        break;
      }
      case 'input_audio_buffer.speech_stopped': {
        this.callbacks.onUserSpeechChange(false);
        break;
      }
      case 'conversation.item.input_audio_transcription.completed': {
        if (typeof msg.transcript === 'string') {
          this.userText = msg.transcript;
          this.emitTranscript();
        }
        break;
      }
      case 'response.audio_transcript.delta': {
        if (typeof msg.delta === 'string') {
          this.assistantText += msg.delta;
          this.interrupted = false;
          this.emitTranscript();
        }
        break;
      }
      case 'response.created': {
        this.assistantText = '';
        this.interrupted = false;
        break;
      }
      case 'response.audio.delta': {
        if (typeof msg.delta === 'string' && msg.delta) {
          this.callbacks.onAssistantSpeakingChange(true);
          this.player.enqueueDirectPcm(base64ToBytes(msg.delta), 24000);
        }
        break;
      }
      case 'response.audio.done':
      case 'response.done': {
        this.callbacks.onAssistantSpeakingChange(false);
        break;
      }
      case 'error': {
        const err = (msg.error as Record<string, unknown> | undefined) ?? {};
        this.callbacks.onError(String(err.message || 'OpenAI Realtime 返回错误'));
        break;
      }
      default:
        break;
    }
  }

  private sendSessionUpdate(cfg: StoredConfig): void {
    const idleTimeout = cfg.idleTimeoutS >= 5 ? Math.min(60, Math.round(cfg.idleTimeoutS)) : 0;
    const sessionPayload: Record<string, unknown> = {
      reply_language: cfg.replyLanguage || 'zh',
      persona: {
        name: cfg.personaName || 'Mochi',
        prompt: cfg.personaPrompt || '',
      },
      instructions: cfg.instructions || '',
      scenario: {
        preset: cfg.scenarioPreset || 'normal',
        description: cfg.scenarioDescription || '',
      },
      idle_timeout_s: idleTimeout,
      wake_policy: {
        type: idleTimeout > 0 ? cfg.wakePolicy || 'speech_and_vision' : 'none',
      },
      tools: [
        {
          type: 'function',
          name: 'set_expression',
          description:
            '切换桌面毛球的面部表情，在开心、惊讶、害羞、委屈、生气、得意、坏笑、思考、好奇等情绪变化时主动调用。',
          parameters: {
            type: 'object',
            properties: {
              expression: {
                type: 'string',
                enum: [
                  'idle',
                  'wonder',
                  'beam',
                  'giggle',
                  'blink_wink',
                  'adore',
                  'blush',
                  'sparkle',
                  'smirk',
                  'sulk',
                  'down',
                  'sob',
                  'grumpy',
                  'blank',
                  'peek_side',
                  'startled',
                  'dizzy',
                  'idea',
                  'doze',
                  'tease',
                  'done_ok',
                ],
              },
            },
            required: ['expression'],
          },
          execution_mode: 'sync',
        },
      ],
    };

    window.mosspuff.mossSendJson({
      action: 'session.update',
      session: sessionPayload,
    });
  }

  private emitPcmFrame(pcmInt16: Int16Array): void {
    if (this.connectionState !== 'connected' && this.connectionState !== 'paused') {
      return;
    }

    // Compute mic RMS level periodically for live UI meter
    const now = performance.now();
    if (now - this.lastMicLevelReportAt >= 80) {
      this.lastMicLevelReportAt = now;
      let sumSq = 0;
      for (let i = 0; i < pcmInt16.length; i++) {
        const v = pcmInt16[i] / 32768;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, pcmInt16.length));
      this.callbacks.onMicLevel(Math.min(1, rms * 4.5));
    }

    const pcm = new Uint8Array(pcmInt16.buffer, pcmInt16.byteOffset, pcmInt16.byteLength);
    this.uploadedSamples16k += BigInt(pcmInt16.length);

    if (this.activeProtocol === 'openai-realtime') {
      window.mosspuff.mossSendJson({
        type: 'input_audio_buffer.append',
        audio: bytesToBase64(pcm),
      });
      return;
    }

    if (this.taggedModeEnabled) {
      const tagged = new Uint8Array(1 + pcm.byteLength);
      tagged[0] = 0x00;
      tagged.set(pcm, 1);
      window.mosspuff.mossSendBinary(tagged);
    } else {
      window.mosspuff.mossSendBinary(pcm);
    }
  }

  private async startMic(): Promise<void> {
    if (this.micStarted || this.micStream) return;
    this.micStarted = true;
    const generation = ++this.micGeneration;
    const isCurrent = () => generation === this.micGeneration;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      // Permission may resolve after disconnect, or after a new session starts.
      if (!isCurrent()) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.micStream = stream;

      const ctx = new AudioContext();
      this.micCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (!isCurrent()) return;

      const source = ctx.createMediaStreamSource(stream);
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;

      // Primary path: inline Blob URL AudioWorklet (100% file:// safe)
      let workletReady = false;
      if (ctx.audioWorklet) {
        const blob = new Blob([INLINE_WORKLET_CODE], { type: 'application/javascript' });
        const blobUrl = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(blobUrl);
          if (!isCurrent()) return;
          const worklet = new AudioWorkletNode(ctx, 'pcm-16k-capture');
          worklet.port.postMessage({ muted: this.micMuted });
          worklet.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
            if (isCurrent()) this.emitPcmFrame(new Int16Array(e.data));
          };
          source.connect(worklet);
          worklet.connect(zeroGain);
          zeroGain.connect(ctx.destination);
          this.micWorklet = worklet;
          workletReady = true;
        } catch (workletErr) {
          if (!isCurrent()) return;
          console.warn('[MossLive] AudioWorklet failed, falling back to ScriptProcessor:', workletErr);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
      }

      // Automatic fallback path if AudioWorklet is unavailable
      if (!workletReady) {
        const ratio = ctx.sampleRate / 16000;
        let frac = 0;
        const processor = ctx.createScriptProcessor(2048, 1, 1);
        processor.onaudioprocess = (ev) => {
          if (!isCurrent()) return;
          const input = ev.inputBuffer.getChannelData(0);
          const outSamples: number[] = [];
          while (frac < input.length) {
            const idx = Math.floor(frac);
            const f = frac - idx;
            const s0 = input[idx];
            const s1 = idx + 1 < input.length ? input[idx + 1] : s0;
            const sample = this.micMuted ? 0 : s0 + (s1 - s0) * f;
            const clamped = Math.max(-1, Math.min(1, sample));
            outSamples.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
            frac += ratio;
          }
          frac -= input.length;
          if (outSamples.length > 0) {
            this.emitPcmFrame(Int16Array.from(outSamples));
          }
        };
        source.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(ctx.destination);
        this.micFallbackNode = processor;
      }

      if (this.activeProtocol !== 'openai-realtime') {
        window.mosspuff.mossSendJson({
          action: 'mic_state',
          enabled: true,
        });
      }
    } catch (err) {
      if (!isCurrent()) return;
      this.stopMic();
      this.callbacks.onError(
        `麦克风初始化失败: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private stopMic(): void {
    this.micGeneration += 1;
    this.micStarted = false;
    if (this.micWorklet) {
      this.micWorklet.port.onmessage = null;
      this.micWorklet.disconnect();
      this.micWorklet = null;
    }
    if (this.micFallbackNode) {
      this.micFallbackNode.onaudioprocess = null;
      this.micFallbackNode.disconnect();
      this.micFallbackNode = null;
    }
    if (this.micCtx) {
      void this.micCtx.close();
      this.micCtx = null;
    }
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) {
        t.stop();
      }
      this.micStream = null;
    }
  }

  private stopCamera(): void {
    this.cameraPending = false;
    if (this.cameraStreamer) {
      const wasRunning = this.cameraStreamer.isRunning();
      this.cameraStreamer.stop();
      this.cameraStreamer = null;
      if (wasRunning) {
        window.mosspuff.mossSendJson({
          action: 'video.state',
          source: 'camera',
          enabled: false,
        });
      }
      this.callbacks.onVideoStateChange('camera', false);
    }
  }

  private stopScreen(): void {
    this.screenPending = false;
    if (this.screenStreamer) {
      const wasRunning = this.screenStreamer.isRunning();
      this.screenStreamer.stop();
      this.screenStreamer = null;
      if (wasRunning) {
        window.mosspuff.mossSendJson({
          action: 'video.state',
          source: 'screen',
          enabled: false,
        });
      }
      this.callbacks.onVideoStateChange('screen', false);
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (this.connectionState === 'connected' || this.connectionState === 'paused') {
        window.mosspuff.mossSendJson({
          action: 'ping',
          timestamp: Date.now(),
        });
      }
    }, 20000);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private setState(state: ConnectionState, detail?: string): void {
    this.connectionState = state;
    this.callbacks.onConnectionChange(state, detail);
  }

  private emitTranscript(): void {
    this.callbacks.onTranscriptChange({
      userText: this.userText,
      assistantText: this.assistantText,
      interrupted: this.interrupted,
    });
  }
}

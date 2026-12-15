import { getActiveProvider, normalizeConfig, type ProviderProtocol, type StoredConfig } from '../../../shared/config';
import { PROVIDER_DEFINITIONS } from '../../../shared/providers';
import type { ConnectionState, PetExpression } from '../../types/electron';
import { isValidExpression } from '../../config/expressions';
import { RealtimeAudioPlayer, type AudioChunkMeta } from '../../services/audioPlayer';
import { MossVideoStreamer, type NegotiatedVideoParams, type VideoSourceKind } from '../../services/videoStreamer';
import { MicrophoneCapture } from '../../infrastructure/realtime/microphoneCapture';
import { base64ToBytes, bytesToBase64, buildMossSessionUpdate, buildOpenAISessionUpdate, detectOpenAISchema, type OpenAISessionSchema } from '../../infrastructure/realtime/protocol';

export interface TranscriptState {
  userText: string;
  assistantText: string;
  interrupted: boolean;
}

export interface RealtimeCallbacks {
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
  onMediaStateChange?: (source: VideoSourceKind, state: MediaSourceState) => void;
  onError: (message: string) => void;
}

export type MediaSourceState = 'off' | 'starting' | 'on';
export interface RealtimeSessionOptions { sessionReadyTimeoutMs?: number; }
export const SESSION_READY_TIMEOUT_MS = 20000;

interface OpenAIAudioProgress {
  contentIndex: number;
  receivedMs: number;
  completedMs: number;
  canTruncate: boolean;
}

export class RealtimeSession {
  private readonly callbacks: RealtimeCallbacks;
  private readonly microphone: MicrophoneCapture;
  private readonly sessionReadyTimeoutMs: number;
  private readyTimer: number | null = null;
  private connectionGeneration = 0;
  private connectionReady = false;
  private disposed = false;
  private openAISchema: OpenAISessionSchema = 'ga';
  private openAIConfigured = false;
  private lastSessionUpdate: string | null = null;
  private lastVoiceId: string | null = null;
  private readonly player: RealtimeAudioPlayer;

  private unsubs: Array<() => void> = [];
  private pingTimer: number | null = null;

  private config: StoredConfig | null = null;
  private activeProtocol: ProviderProtocol = 'moss-live';
  private sessionId: string | null = null;
  private memoryState: 'off' | 'requested' | 'active' | 'unconfirmed' = 'off';
  private connectionState: ConnectionState = 'disconnected';
  private taggedModeEnabled = false;
  private negotiatedVideo: NegotiatedVideoParams | null = null;
  private mediaConfigureRetried = false;

  private uploadedSamples16k = 0n;
  private lastMicLevelReportAt = 0;
  private readonly videoStreamers: Record<VideoSourceKind, MossVideoStreamer | null> = { camera: null, screen: null };
  private readonly mediaState: Record<VideoSourceKind, MediaSourceState> = { camera: 'off', screen: 'off' };

  // Transcript tracking
  private userText = '';
  private assistantText = '';
  private interrupted = false;
  private activeRunId: string | null = null;
  private activeTurnId: string | null = null;
  private displayedReply: { runId: string; turnId: string } | null = null;
  private readonly stoppedMossResponses = new Set<string>();
  private readonly mossPlaybackResponses = new Map<string, string>();
  private interruptedOpenAIResponses = new Set<string>();
  private readonly openAIPlayback = new Map<string, Map<string, OpenAIAudioProgress>>();
  private readonly openAIDoneResponses = new Set<string>();
  private audioChunkSequence = 0;
  private handledToolCallIds = new Set<string>();
  private pendingToolCallIds = new Set<string>();

  constructor(callbacks: RealtimeCallbacks, options: RealtimeSessionOptions = {}) {
    this.callbacks = callbacks;
    this.microphone = new MicrophoneCapture((frame) => this.emitPcmFrame(frame));
    this.sessionReadyTimeoutMs = Number.isFinite(options.sessionReadyTimeoutMs) && options.sessionReadyTimeoutMs! > 0
      ? options.sessionReadyTimeoutMs! : SESSION_READY_TIMEOUT_MS;
    this.player = new RealtimeAudioPlayer({
      onChunkCompleted: (meta) => {
        if (this.activeProtocol === 'openai-realtime') {
          const progress = this.openAIPlayback.get(meta.run_id)?.get(meta.turn_id);
          if (progress) progress.completedMs += meta.duration_ms ?? 0;
          return;
        }
        window.mosspuff.mossSendJson({
          action: 'playback.chunk.completed',
          run_id: meta.run_id,
          turn_id: meta.turn_id,
          chunk_id: meta.chunk_id,
        });
      },
      onResponseCompleted: (runId, turnId) => {
        if (this.activeProtocol === 'openai-realtime') {
          this.openAIPlayback.get(runId)?.delete(turnId);
          this.finishOpenAIResponse(runId);
          return;
        }
        if (this.stoppedMossResponses.has(runId)) return;
        this.mossPlaybackResponses.delete(runId);
        window.mosspuff.mossSendJson({
          action: 'playback.completed',
          run_id: runId,
          turn_id: turnId,
        });
        if (this.activeRunId === runId && (!this.activeTurnId || this.activeTurnId === turnId)) {
          this.activeRunId = null;
          this.callbacks.onAssistantSpeakingChange(false);
        }
      },
      onPlaybackStopped: (runId, turnId, playedAudioMs) => {
        if (this.activeProtocol === 'openai-realtime') {
          const progress = this.openAIPlayback.get(runId)?.get(turnId);
          if (progress?.canTruncate) {
            // WebSocket clients own playback, so the server needs the heard
            // boundary to remove unplayed audio/text from its conversation.
            window.mosspuff.mossSendJson({
              type: 'conversation.item.truncate', item_id: turnId, content_index: progress.contentIndex,
              audio_end_ms: Math.floor(Math.min(progress.receivedMs, progress.completedMs + playedAudioMs)),
            });
          }
          return;
        }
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
    return this.videoStreamers.camera?.isRunning() ?? false;
  }

  public isScreenActive(): boolean {
    return this.videoStreamers.screen?.isRunning() ?? false;
  }

  public async connect(input: StoredConfig): Promise<void> {
    if (this.disposed) return;
    const config = normalizeConfig(input);
    const provider = getActiveProvider(config);
    const key = provider.apiKey.trim();
    if (!key) {
      this.callbacks.onError(`请先填写「${provider.name}」的 API Key`);
      return;
    }

    this.releaseConnection(true);
    const generation = this.connectionGeneration;
    this.config = config;
    this.activeProtocol = provider.protocol;
    // Keep the handshake and attach request paired even if settings change while connecting.
    const memoryUser = provider.mossMemory?.enabled ? provider.mossMemory.userId : undefined;
    this.memoryState = memoryUser ? 'requested' : 'off';
    this.taggedModeEnabled = false;
    this.negotiatedVideo = null;
    this.mediaConfigureRetried = false;
    this.openAIConfigured = false;
    this.openAISchema = 'ga';
    this.uploadedSamples16k = 0n;
    this.userText = '';
    this.assistantText = '';
    this.interrupted = false;
    this.interruptedOpenAIResponses.clear();
    this.audioChunkSequence = 0;
    this.handledToolCallIds.clear();
    this.pendingToolCallIds.clear();
    this.emitTranscript();
    this.setState('connecting', `正在连接 ${provider.name}…`);
    this.readyTimer = window.setTimeout(() => {
      if (generation === this.connectionGeneration && !this.connectionReady) {
        this.failConnection('连接超时：服务尚未完成会话配置，请检查网络、模型和接口地址后重试');
      }
    }, this.sessionReadyTimeoutMs);

    try {
      await this.player.init();
      if (generation !== this.connectionGeneration || this.disposed) return;
      this.bindIpcListeners(generation);
      window.mosspuff.mossConnect({
        apiKey: key, baseUrl: provider.baseUrl, model: provider.model, protocol: provider.protocol,
        ...(memoryUser && { user: memoryUser }),
      });
    } catch (error) {
      if (generation === this.connectionGeneration) {
        this.failConnection(`连接初始化失败: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  public async disconnect(): Promise<void> {
    this.releaseConnection(true);
    this.setState('disconnected');
  }

  private releaseConnection(notifyTransport: boolean): void {
    this.connectionGeneration += 1;
    this.clearReadyTimer();
    this.connectionReady = false;
    this.lastSessionUpdate = null;
    this.lastVoiceId = null;
    this.stopPing();
    this.stopVideo('camera');
    this.stopVideo('screen');
    this.microphone.stop();
    this.player.stopAll();
    this.openAIPlayback.clear();
    this.openAIDoneResponses.clear();
    this.stoppedMossResponses.clear();
    this.mossPlaybackResponses.clear();
    this.callbacks.onAssistantSpeakingChange(false);
    this.callbacks.onUserSpeechChange(false);
    this.callbacks.onToolActivity(false);
    this.callbacks.onMicLevel(0);
    if (notifyTransport && this.connectionState !== 'disconnected') window.mosspuff.mossDisconnect();
    this.unbindIpcListeners();
    this.sessionId = null;
    this.memoryState = 'off';
    this.activeRunId = null;
    this.activeTurnId = null;
    this.displayedReply = null;
  }

  private clearReadyTimer(): void {
    if (this.readyTimer !== null) window.clearTimeout(this.readyTimer);
    this.readyTimer = null;
  }

  private failConnection(message: string): void {
    this.releaseConnection(true);
    this.setState('error', message);
    this.callbacks.onError(message);
  }

  public setMicMuted(muted: boolean): void {
    this.microphone.setMuted(muted);
    if (muted) {
      this.callbacks.onMicLevel(0);
    }
  }

  public updateSessionLive(patchConfig: StoredConfig): void {
    this.config = normalizeConfig(patchConfig);
    if (this.connectionState !== 'connected' && this.connectionState !== 'paused') return;
    if (this.activeProtocol === 'openai-realtime') {
      this.sendSessionUpdate(buildOpenAISessionUpdate(this.config, this.openAISchema));
      return;
    }
    this.sendMossVoice();
    this.sendSessionUpdate(buildMossSessionUpdate(this.config));
  }

  private sendSessionUpdate(payload: Record<string, unknown>, force = false): void {
    const serialized = JSON.stringify(payload);
    if (!force && serialized === this.lastSessionUpdate) return;
    window.mosspuff.mossSendJson(payload);
    this.lastSessionUpdate = serialized;
  }

  private sendMossVoice(force = false): void {
    const voiceId = this.config?.voiceId;
    if (!voiceId || (!force && voiceId === this.lastVoiceId)) return;
    window.mosspuff.mossSendJson({ action: 'change_voice', voice_name: voiceId });
    this.lastVoiceId = voiceId;
  }

  public toggleCamera(): Promise<boolean> { return this.toggleVideo('camera'); }
  public toggleScreen(): Promise<boolean> { return this.toggleVideo('screen'); }

  private async toggleVideo(source: VideoSourceKind): Promise<boolean> {
    if (this.mediaState[source] !== 'off') {
      this.stopVideo(source);
      return false;
    }
    if (this.connectionState !== 'connected' && this.connectionState !== 'paused') {
      this.callbacks.onError('请先连接实时语音后再开启画面');
      return false;
    }
    if (!PROVIDER_DEFINITIONS[this.activeProtocol].supportsVideo || !this.negotiatedVideo) {
      this.callbacks.onError('当前接口未协商视频流通道，暂不支持开启画面');
      return false;
    }
    const generation = this.connectionGeneration;
    const streamer = new MossVideoStreamer({
      source,
      getSampleCount16k: () => this.uploadedSamples16k,
      onPacket: (packet) => {
        if (generation === this.connectionGeneration && this.videoStreamers[source] === streamer && this.mediaState[source] === 'on') {
          window.mosspuff.mossSendBinary(packet);
        }
      },
      onEnded: () => {
        if (this.videoStreamers[source] === streamer) this.stopVideo(source);
      },
    });
    this.videoStreamers[source] = streamer;
    this.setMediaState(source, 'starting');
    try {
      await streamer.start(this.negotiatedVideo);
      if (this.videoStreamers[source] !== streamer || generation !== this.connectionGeneration) {
        streamer.stop();
        return false;
      }
      window.mosspuff.mossSendJson({ action: 'video.state', source, enabled: true });
      this.setMediaState(source, 'on');
      return true;
    } catch (error) {
      if (this.videoStreamers[source] !== streamer) {
        streamer.stop();
        return false;
      }
      this.stopVideo(source);
      const label = source === 'camera' ? '摄像头' : '屏幕共享';
      this.callbacks.onError(`开启${label}失败: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  private setMediaState(source: VideoSourceKind, state: MediaSourceState): void {
    if (this.mediaState[source] === state) return;
    this.mediaState[source] = state;
    this.callbacks.onMediaStateChange?.(source, state);
    if (state !== 'starting') this.callbacks.onVideoStateChange(source, state === 'on');
  }

  private stopVideo(source: VideoSourceKind): void {
    const wasEnabled = this.mediaState[source] === 'on';
    this.videoStreamers[source]?.stop();
    this.videoStreamers[source] = null;
    if (wasEnabled) window.mosspuff.mossSendJson({ action: 'video.state', source, enabled: false });
    this.setMediaState(source, 'off');
  }

  public dispose(): void {
    this.disposed = true;
    void this.disconnect();
    this.player.dispose();
  }

  // ---------------- Internal Protocol Flow ----------------

  private bindIpcListeners(generation: number): void {
    this.unbindIpcListeners();
    const isCurrent = () => generation === this.connectionGeneration && !this.disposed;
    this.unsubs.push(
      window.mosspuff.onMossOpen(() => {
        if (!isCurrent()) return;
        if (this.activeProtocol === 'openai-realtime') {
          // session.created declares GA vs legacy schema. Wait for its actual
          // configuration acknowledgment before opening the microphone.
          return;
        }
        window.mosspuff.mossSendJson({
          action: 'attach_session', session_id: null,
          ...(this.memoryState === 'requested' && { memory_scope: 'user' }),
        });
        this.startPing();
      }),
      window.mosspuff.onMossJson((message) => {
        if (isCurrent()) this.handleServerEvent(message);
      }),
      window.mosspuff.onMossBinary((bytes) => {
        if (isCurrent()) this.player.enqueuePcmBinary(bytes);
      }),
      window.mosspuff.onMossClose((info) => {
        if (!isCurrent()) return;
        this.releaseConnection(false);
        this.setState('disconnected', info.reason ? `已断开 (${info.reason})` : '已断开连接');
      }),
      window.mosspuff.onMossError((message) => {
        if (!isCurrent()) return;
        if (!this.connectionReady) this.failConnection(message);
        else this.callbacks.onError(message);
      }),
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
        if (this.memoryState === 'requested') {
          this.memoryState = data.memory_scope === 'user' ? 'active' : 'unconfirmed';
        }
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

        this.sendMossVoice(true);
        this.sendSessionUpdate(buildMossSessionUpdate(cfg), true);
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
          this.lastSessionUpdate = null;
          const message = `会话配置失败: ${String(data.error)}`;
          if (!this.connectionReady) this.failConnection(message);
          else this.callbacks.onError(message);
          return;
        }
        this.connectionReady = true;
        this.clearReadyTimer();
        if (this.connectionState === 'connecting') this.setState('connected', '已连接 · 麦克风就绪，直接说话');
        else if (this.connectionState === 'paused') this.setState('paused', '已连接（待机中 · 直接开口唤醒）');
        if (this.config) this.updateSessionLive(this.config);
        void this.startMic();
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
        this.interruptMossOnSpeech();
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
        if (this.stoppedMossResponses.has(String(data.run_id || ''))) break;
        this.activeRunId = String(data.run_id || '');
        this.activeTurnId = String(data.turn_id || '');
        this.displayedReply = { runId: this.activeRunId, turnId: this.activeTurnId };
        this.interrupted = false;
        break;
      }

      case 'output.transcript.updated':
      case 'output.transcript.done': {
        if (this.stoppedMossResponses.has(String(data.run_id || ''))) break;
        if (!this.matchesDisplayedReply(data)) break;
        if (typeof data.text === 'string') {
          this.assistantText = data.text;
          this.emitTranscript();
        }
        break;
      }

      case 'response.audio.started': {
        if (this.stoppedMossResponses.has(String(data.run_id || ''))) break;
        this.activeRunId = String(data.run_id || '');
        this.activeTurnId = String(data.turn_id || '');
        this.mossPlaybackResponses.set(this.activeRunId, this.activeTurnId);
        this.displayedReply = { runId: this.activeRunId, turnId: this.activeTurnId };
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
        if (!this.stoppedMossResponses.has(meta.run_id)) this.mossPlaybackResponses.set(meta.run_id, meta.turn_id);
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
        const stopped = this.stopMossResponse(runId, turnId);
        if (!stopped || !this.matchesDisplayedReply(data)) break;
        this.callbacks.onAssistantSpeakingChange(false);
        this.callbacks.onInterrupted();
        break;
      }

      case 'response.interrupted': {
        const runId = String(data.run_id || this.displayedReply?.runId || '');
        const turnId = String(data.turn_id || this.mossPlaybackResponses.get(runId)
          || (this.displayedReply?.runId === runId ? this.displayedReply.turnId : '') || '');
        // This is a terminal event, including playback failures. A missing or
        // delayed audio.stop must not leave actual queued audio running.
        if (runId) this.stopMossResponse(runId, turnId);
        if (!this.matchesDisplayedReply(data)) break;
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
          if (!this.mossPlaybackResponses.has(this.activeRunId)) this.activeRunId = null;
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
        this.lastSessionUpdate = null;
        this.lastVoiceId = null;
        const errObj = (data.error as Record<string, unknown> | undefined) ?? {};
        const code = String(errObj.code || '');
        const errMsg = String(errObj.message || '服务端返回错误');
        if (this.memoryState === 'requested' && code.includes('memory_scope')) {
          this.failConnection('长期记忆配置失败，请关闭长期记忆后重试 · ' + errMsg);
          return;
        }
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

  private matchesDisplayedReply(data: Record<string, unknown>): boolean {
    if (typeof data.run_id !== 'string' || !data.run_id) return true;
    return this.displayedReply !== null && data.run_id === this.displayedReply.runId
      && (!data.turn_id || !this.displayedReply.turnId || data.turn_id === this.displayedReply.turnId);
  }

  private stopMossResponse(runId: string, turnId: string): boolean {
    if (this.stoppedMossResponses.has(runId)) return false;
    this.stoppedMossResponses.add(runId);
    this.mossPlaybackResponses.delete(runId);
    this.player.stopResponse(runId, turnId);
    if (this.activeRunId === runId) this.activeRunId = null;
    return true;
  }

  private interruptMossOnSpeech(): void {
    if (!this.config?.interruptOnSpeech) return;
    // The server has already identified speech. This optional policy removes
    // the later semantic-stop wait; it makes no claims about local VAD latency.
    const replies = new Map(this.mossPlaybackResponses);
    if (this.activeRunId) replies.set(this.activeRunId, this.activeTurnId || '');
    let interrupted = false;
    for (const [runId, turnId] of replies) {
      if (!runId || this.stoppedMossResponses.has(runId)) continue;
      window.mosspuff.mossSendJson({ action: 'response.cancel', run_id: runId });
      interrupted = this.stopMossResponse(runId, turnId) || interrupted;
    }
    if (!interrupted) return;
    this.interrupted = true;
    this.callbacks.onAssistantSpeakingChange(false);
    this.callbacks.onToolActivity(false);
    this.callbacks.onInterrupted();
    this.emitTranscript();
  }

  private handleOpenAIRealtimeEvent(msg: Record<string, unknown>): void {
    const type = String(msg.type || '');
    const response = msg.response && typeof msg.response === 'object' ? msg.response as Record<string, unknown> : {};
    const responseId = String(msg.response_id || response.id || '');
    if (responseId && this.interruptedOpenAIResponses.has(responseId)) return;
    switch (type) {
      case 'session.created': {
        if (this.openAIConfigured || !this.config) break;
        const session = msg.session && typeof msg.session === 'object' ? msg.session as Record<string, unknown> : {};
        this.sessionId = String(session.id || '');
        this.openAISchema = detectOpenAISchema(session);
        this.openAIConfigured = true;
        window.mosspuff.mossSendJson(buildOpenAISessionUpdate(this.config, this.openAISchema, true));
        // Initial setup includes audio fields; later updates compare only the
        // safe live-update payload so local preferences do not trigger a send.
        this.lastSessionUpdate = JSON.stringify(buildOpenAISessionUpdate(this.config, this.openAISchema));
        break;
      }
      case 'session.updated': {
        if (!this.openAIConfigured) break;
        this.connectionReady = true;
        this.clearReadyTimer();
        this.setState('connected', '已连接 · 实时语音在线');
        if (this.config) this.updateSessionLive(this.config);
        void this.startMic();
        break;
      }
      case 'input_audio_buffer.speech_started': {
        this.callbacks.onUserSpeechChange(true);
        if (this.activeRunId) {
          this.interruptedOpenAIResponses.add(this.activeRunId);
        }
        for (const [runId, items] of this.openAIPlayback) {
          this.interruptedOpenAIResponses.add(runId);
          for (const itemId of items.keys()) this.player.stopResponse(runId, itemId);
        }
        while (this.interruptedOpenAIResponses.size > 64) this.interruptedOpenAIResponses.delete(this.interruptedOpenAIResponses.values().next().value!);
        this.player.stopAll();
        this.openAIPlayback.clear();
        this.openAIDoneResponses.clear();
        this.interrupted = true;
        this.activeRunId = null;
        this.callbacks.onAssistantSpeakingChange(false);
        this.callbacks.onInterrupted();
        this.emitTranscript();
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
      case 'response.audio_transcript.delta':
      case 'response.output_audio_transcript.delta': {
        if (typeof msg.delta === 'string') {
          this.assistantText += msg.delta;
          this.interrupted = false;
          this.emitTranscript();
        }
        break;
      }
      case 'response.created': {
        this.assistantText = '';
        this.activeRunId = responseId || null;
        this.interrupted = false;
        this.emitTranscript();
        break;
      }
      case 'response.audio.delta':
      case 'response.output_audio.delta': {
        if (typeof msg.delta === 'string' && msg.delta) {
          try {
            const bytes = base64ToBytes(msg.delta);
            if (bytes.byteLength < 2) break;
            const rate = PROVIDER_DEFINITIONS['openai-realtime'].outputSampleRate;
            const runId = responseId || this.activeRunId;
            const itemId = String(msg.item_id || 'audio');
            const durationMs = Math.floor(bytes.byteLength / 2) / rate * 1000;
            const meta = runId ? { run_id: runId, turn_id: itemId, chunk_id: String(++this.audioChunkSequence), duration_ms: durationMs } : undefined;
            if (runId) {
              if (!this.openAIPlayback.has(runId)) this.openAIPlayback.set(runId, new Map());
              const items = this.openAIPlayback.get(runId)!;
              if (!items.has(itemId)) items.set(itemId, {
                contentIndex: typeof msg.content_index === 'number' && Number.isInteger(msg.content_index) && msg.content_index >= 0 ? msg.content_index : 0,
                receivedMs: 0, completedMs: 0, canTruncate: typeof msg.item_id === 'string' && Boolean(msg.item_id),
              });
              items.get(itemId)!.receivedMs += durationMs;
              this.activeRunId = runId;
            }
            this.player.enqueueDirectPcm(bytes, rate, meta);
            this.callbacks.onAssistantSpeakingChange(true);
          } catch {
            this.callbacks.onError('收到无法解码的语音数据');
          }
        }
        break;
      }
      case 'response.audio.done':
      case 'response.output_audio.done': {
        const runId = responseId || this.activeRunId;
        if (runId) this.player.markAudioDone(runId, String(msg.item_id || 'audio'));
        break;
      }
      case 'response.done': {
        const runId = responseId || this.activeRunId;
        if (runId) {
          this.openAIDoneResponses.add(runId);
          for (const itemId of [...(this.openAIPlayback.get(runId)?.keys() ?? [])]) this.player.markAudioDone(runId, itemId);
          this.finishOpenAIResponse(runId);
        } else this.callbacks.onAssistantSpeakingChange(false);
        break;
      }
      case 'error': {
        this.lastSessionUpdate = null;
        const err = (msg.error as Record<string, unknown> | undefined) ?? {};
        const message = String(err.message || 'OpenAI Realtime 返回错误');
        if (!this.connectionReady) this.failConnection(message);
        else this.callbacks.onError(message);
        break;
      }
      default:
        break;
    }
  }

  private finishOpenAIResponse(runId: string): void {
    if (!this.openAIDoneResponses.has(runId) || this.openAIPlayback.get(runId)?.size) return;
    this.openAIDoneResponses.delete(runId);
    this.openAIPlayback.delete(runId);
    if (this.activeRunId === runId) {
      this.activeRunId = null;
      this.callbacks.onAssistantSpeakingChange(false);
    }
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
    this.uploadedSamples16k += BigInt(Math.round(pcmInt16.length * 16000 / PROVIDER_DEFINITIONS[this.activeProtocol].inputSampleRate));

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
    const generation = this.connectionGeneration;
    try {
      const started = await this.microphone.start(PROVIDER_DEFINITIONS[this.activeProtocol].inputSampleRate);
      if (!started || generation !== this.connectionGeneration) return;
      if (this.activeProtocol !== 'openai-realtime') {
        window.mosspuff.mossSendJson({ action: 'mic_state', enabled: true });
      }
    } catch (error) {
      if (generation !== this.connectionGeneration) return;
      this.callbacks.onError(`麦克风初始化失败: ${error instanceof Error ? error.message : String(error)}`);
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
    if (state === 'connected' || state === 'paused') {
      if (this.memoryState === 'active') detail = `${detail} · 长期记忆已启用`;
      if (this.memoryState === 'unconfirmed') detail = `${detail} · 接口未确认长期记忆`;
    }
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

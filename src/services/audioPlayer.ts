export interface AudioChunkMeta {
  run_id: string;
  turn_id: string;
  chunk_id: string;
  duration_ms?: number;
}

interface ScheduledChunk {
  meta: AudioChunkMeta;
  source: AudioBufferSourceNode;
  startTime: number;
  durationSec: number;
  completed: boolean;
}

export interface AudioPlayerCallbacks {
  onChunkCompleted: (meta: AudioChunkMeta) => void;
  onResponseCompleted: (runId: string, turnId: string) => void;
  onPlaybackStopped: (runId: string, turnId: string, playedAudioMs: number) => void;
  onAudioLevel: (level: number) => void;
}

const SAMPLE_RATE = 48000;

export class RealtimeAudioPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuf: Uint8Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;
  private nextPlayTime = 0;

  private pendingContexts: AudioChunkMeta[] = [];
  private scheduled: ScheduledChunk[] = [];
  private doneResponses = new Set<string>();
  private stoppedResponses = new Set<string>();
  private readonly callbacks: AudioPlayerCallbacks;

  constructor(callbacks: AudioPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  public async init(): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.6;
      this.analyser.connect(this.ctx.destination);
      this.levelBuf = new Uint8Array(this.analyser.fftSize);
      this.startMeter();
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  public enqueueContext(meta: AudioChunkMeta): void {
    this.pendingContexts.push(meta);
  }

  public enqueuePcmBinary(bytes: Uint8Array): void {
    if (!this.ctx || !this.analyser) return;
    const meta = this.pendingContexts.shift();
    if (!meta) return;
    // Consume canceled contexts as well, so their following PCM cannot be
    // mistaken for a new reply. A stopped response never resumes from its tail.
    if (this.stoppedResponses.has(responseKey(meta.run_id, meta.turn_id))) return;

    // Empty chunk still needs playback confirmation per protocol
    if (bytes.byteLength < 2) {
      this.callbacks.onChunkCompleted(meta);
      this.checkResponseCompletion(meta.run_id, meta.turn_id);
      return;
    }

    this.schedulePcmBuffer(bytes, SAMPLE_RATE, meta);
  }

  public enqueueDirectPcm(bytes: Uint8Array, sampleRate = 24000, meta: AudioChunkMeta | null = null): void {
    if (!this.ctx || !this.analyser || bytes.byteLength < 2) return;
    if (meta && this.stoppedResponses.has(responseKey(meta.run_id, meta.turn_id))) return;
    this.schedulePcmBuffer(bytes, sampleRate, meta);
  }

  private schedulePcmBuffer(
    bytes: Uint8Array,
    inputSampleRate: number,
    meta: AudioChunkMeta | null
  ): void {
    if (!this.ctx || !this.analyser) return;

    const sampleCount = Math.floor(bytes.byteLength / 2);
    const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
    const floatData = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      floatData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const audioBuffer = this.ctx.createBuffer(1, sampleCount, inputSampleRate);
    audioBuffer.copyToChannel(floatData, 0);

    const source = this.ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.analyser);

    const now = this.ctx.currentTime;
    const startTime = Math.max(now + 0.015, this.nextPlayTime);
    const durationSec = sampleCount / inputSampleRate;
    this.nextPlayTime = startTime + durationSec;

    const item: ScheduledChunk = {
      meta: meta ?? { run_id: 'direct', turn_id: '0', chunk_id: String(now) },
      source,
      startTime,
      durationSec,
      completed: false,
    };
    this.scheduled.push(item);

    source.onended = () => {
      if (item.completed) return;
      item.completed = true;
      source.onended = null;
      source.disconnect();
      this.scheduled = this.scheduled.filter((s) => s !== item);
      if (meta) {
        this.callbacks.onChunkCompleted(meta);
        this.checkResponseCompletion(meta.run_id, meta.turn_id);
      }
    };

    source.start(startTime);
  }

  public markAudioDone(runId: string, turnId: string): void {
    const key = responseKey(runId, turnId);
    if (this.stoppedResponses.has(key)) return;
    this.doneResponses.add(key);
    this.checkResponseCompletion(runId, turnId);
  }

  public stopResponse(runId: string, turnId: string): void {
    const key = responseKey(runId, turnId);
    if (this.stoppedResponses.has(key)) return;
    this.stoppedResponses.add(key);
    this.doneResponses.delete(key);

    // Clear un-paired pending contexts for this response
    this.pendingContexts = this.pendingContexts.filter(
      (c) => !(c.run_id === runId && c.turn_id === turnId)
    );

    const now = this.ctx?.currentTime ?? 0;
    const matching = this.scheduled.filter(
      (s) => s.meta.run_id === runId && s.meta.turn_id === turnId
    );
    this.scheduled = this.scheduled.filter(
      (s) => !(s.meta.run_id === runId && s.meta.turn_id === turnId)
    );

    let playedAudioMs = 0;
    let foundActive = false;

    for (const item of matching) {
      if (item.completed) continue;
      const elapsedSec = now - item.startTime;

      if (elapsedSec >= item.durationSec) {
        // Already finished playing; report chunk completion before playback.stopped
        item.completed = true;
        item.source.onended = null;
        this.callbacks.onChunkCompleted(item.meta);
      } else {
        if (!foundActive && elapsedSec > 0) {
          playedAudioMs = Math.min(
            Math.round(item.durationSec * 1000),
            Math.round(elapsedSec * 1000)
          );
          foundActive = true;
        }
        item.completed = true;
        item.source.onended = null;
        try {
          item.source.stop();
        } catch {
          // already stopped
        }
      }
      item.source.disconnect();
    }

    // Removing the queue tail must also remove its reserved playback time.
    if (this.ctx) {
      this.nextPlayTime = this.scheduled.reduce(
        (end, item) => Math.max(end, item.startTime + item.durationSec),
        this.ctx.currentTime
      );
    }

    this.callbacks.onPlaybackStopped(runId, turnId, playedAudioMs);
  }

  public stopAll(): void {
    this.pendingContexts = [];
    this.doneResponses.clear();
    this.stoppedResponses.clear();
    for (const item of this.scheduled) {
      item.completed = true;
      item.source.onended = null;
      try {
        item.source.stop();
      } catch {
        // ignore
      }
      item.source.disconnect();
    }
    this.scheduled = [];
    if (this.ctx) {
      this.nextPlayTime = this.ctx.currentTime;
    }
    this.callbacks.onAudioLevel(0);
  }

  public dispose(): void {
    this.stopAll();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.analyser?.disconnect();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.analyser = null;
    this.levelBuf = null;
  }

  private checkResponseCompletion(runId: string, turnId: string): void {
    const key = responseKey(runId, turnId);
    if (!this.doneResponses.has(key)) return;
    const stillPlaying = this.scheduled.some(
      (s) => s.meta.run_id === runId && s.meta.turn_id === turnId && !s.completed
    );
    const stillPending = this.pendingContexts.some(
      (c) => c.run_id === runId && c.turn_id === turnId
    );
    if (!stillPlaying && !stillPending) {
      this.doneResponses.delete(key);
      this.callbacks.onResponseCompleted(runId, turnId);
    }
  }

  private startMeter(): void {
    const loop = () => {
      if (this.analyser && this.levelBuf && this.scheduled.length > 0) {
        this.analyser.getByteTimeDomainData(this.levelBuf);
        let sumSq = 0;
        for (let i = 0; i < this.levelBuf.length; i++) {
          const v = (this.levelBuf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / this.levelBuf.length);
        this.callbacks.onAudioLevel(Math.min(1, rms * 3.2));
      } else {
        this.callbacks.onAudioLevel(0);
      }
      this.rafId = window.requestAnimationFrame(loop);
    };
    this.rafId = window.requestAnimationFrame(loop);
  }
}

function responseKey(runId: string, turnId: string): string {
  return `${runId}::${turnId}`;
}

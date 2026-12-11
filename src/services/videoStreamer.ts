export type VideoSourceKind = 'camera' | 'screen';

export interface NegotiatedVideoParams {
  codec: string;
  fps: number;
  bitrate_kbps: number;
  max_long_side: number;
  keyframe_interval_ms: number;
}

/**
 * Captures webcam or desktop screen, encodes via Chromium WebCodecs VideoEncoder,
 * and packs frames into MOSS-Live 1.1 tagged-v1 binary packets:
 *   [0]      tag: 0x05 (camera) or 0x06 (screen)
 *   [1..8]   uint64 LE: current 16kHz mic sample counter
 *   [9]      flags: bit0=keyframe (0x01 or 0x00)
 *   [10..]   raw encoded frame bytes (VP8 / VP9 / H.264 Annex B)
 */
export class MossVideoStreamer {
  private readonly source: VideoSourceKind;
  private readonly tagByte: number;
  private readonly getSampleCount16k: () => bigint;
  private readonly onPacket: (packet: Uint8Array) => void;
  private readonly onEnded?: () => void;

  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private canvasCtx: CanvasRenderingContext2D | null = null;
  private encoder: VideoEncoder | null = null;
  private timerId: number | null = null;
  private frameIndex = 0;
  private running = false;
  private generation = 0;
  private cancelPendingWait: (() => void) | null = null;
  private readonly captureSamples = new Map<number, bigint>();
  private lastFrameTimestamp = -1;

  constructor(options: {
    source: VideoSourceKind;
    getSampleCount16k: () => bigint;
    onPacket: (packet: Uint8Array) => void;
    onEnded?: () => void;
  }) {
    this.source = options.source;
    this.tagByte = options.source === 'camera' ? 0x05 : 0x06;
    this.getSampleCount16k = options.getSampleCount16k;
    this.onPacket = options.onPacket;
    this.onEnded = options.onEnded;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public async start(params: NegotiatedVideoParams): Promise<MediaStream> {
    this.stop();
    const generation = this.generation;
    try {
      return await this.startCapture(params, generation);
    } catch (err) {
      // A superseded start must never tear down its replacement.
      if (generation === this.generation) this.stop();
      throw err;
    }
  }

  private async startCapture(params: NegotiatedVideoParams, generation: number): Promise<MediaStream> {
    const assertCurrent = () => {
      if (generation !== this.generation) {
        throw new DOMException('视频启动已取消', 'AbortError');
      }
    };

    if (typeof VideoEncoder === 'undefined') {
      throw new Error('当前环境不支持 WebCodecs VideoEncoder，无法发送实时视频流');
    }

    const acquireStream = async (): Promise<MediaStream> => {
      if (this.source === 'camera') {
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: 640 },
              height: { ideal: 480 },
              frameRate: { ideal: 15, max: 30 },
            },
            audio: false,
          });
        } catch (err) {
          assertCurrent();
          // Windows Media Foundation sometimes takes ~250ms to release a recently closed webcam
          const name = err instanceof DOMException ? err.name : '';
          if (name === 'NotReadableError' || name === 'AbortError') {
            await this.waitForStartup(350);
            assertCurrent();
            return await navigator.mediaDevices.getUserMedia({
              video: {
                width: { ideal: 640 },
                height: { ideal: 480 },
                frameRate: { ideal: 15, max: 30 },
              },
              audio: false,
            });
          }
          throw err;
        }
      }
      return await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 5, max: 10 },
        },
        audio: false,
      });
    };

    const stream = await acquireStream();
    if (generation !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      assertCurrent();
    }

    this.stream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        if (generation !== this.generation) return;
        this.stop();
        this.onEnded?.();
      };
    }

    const videoEl = document.createElement('video');
    videoEl.srcObject = stream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    this.videoEl = videoEl;
    await videoEl.play();
    assertCurrent();

    // Wait briefly if metadata dimensions aren't populated yet
    if (videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      await this.waitForStartup(600, videoEl);
      assertCurrent();
    }

    const rawW = videoEl.videoWidth || (this.source === 'screen' ? 1920 : 640);
    const rawH = videoEl.videoHeight || (this.source === 'screen' ? 1080 : 480);
    // Screen sharing prioritizes sharp readable desktop text (up to negotiated 1920px @ 2fps);
    // camera stays compact (<= 640px @ 3fps) so simultaneous camera + screen never blurs text.
    const isScreen = this.source === 'screen';
    const maxLong = isScreen
      ? Math.min(params.max_long_side || 1600, 1920)
      : Math.min(params.max_long_side || 640, 640);
    const scale = Math.min(1, maxLong / Math.max(rawW, rawH));
    // Video codecs require even width/height
    const encW = Math.max(64, Math.floor((rawW * scale) / 2) * 2);
    const encH = Math.max(64, Math.floor((rawH * scale) / 2) * 2);

    this.canvas = document.createElement('canvas');
    this.canvas.width = encW;
    this.canvas.height = encH;
    this.canvasCtx = this.canvas.getContext('2d');
    if (!this.canvasCtx) throw new Error('无法创建视频绘制上下文');
    this.canvasCtx.imageSmoothingEnabled = true;
    this.canvasCtx.imageSmoothingQuality = 'high';

    const codecName = mapWebCodecsString(params.codec);
    const sendFps = isScreen
      ? Math.max(1, Math.min(params.fps || 2, 2))
      : Math.max(1, Math.min(params.fps || 3, 3));
    const serverBitrateBps = (params.bitrate_kbps || (isScreen ? 1800 : 600)) * 1000;
    // The negotiated bitrate is an upper budget, not a request to raise low budgets.
    const bitrate = isScreen
      ? Math.min(serverBitrateBps, 2_500_000)
      : Math.min(serverBitrateBps, 600_000);

    const fail = (err: unknown) => {
      if (generation !== this.generation || !this.running) return;
      console.error('[MossVideoStreamer] encoder error:', err);
      this.stop();
      this.onEnded?.();
    };

    const encoder = new VideoEncoder({
      output: (chunk) => {
        if (!this.running || generation !== this.generation) return;
        const capturedAt = this.captureSamples.get(chunk.timestamp);
        if (capturedAt === undefined) return;
        this.captureSamples.delete(chunk.timestamp);
        const payloadSize = chunk.byteLength;
        const packet = new Uint8Array(10 + payloadSize);
        packet[0] = this.tagByte;
        const dv = new DataView(packet.buffer);
        dv.setBigUint64(1, capturedAt, true);
        packet[9] = chunk.type === 'key' ? 0x01 : 0x00;
        chunk.copyTo(packet.subarray(10));
        this.onPacket(packet);
      },
      error: fail,
    });

    const config: VideoEncoderConfig = {
      codec: codecName,
      width: encW,
      height: encH,
      bitrate,
      framerate: sendFps,
      latencyMode: 'realtime',
    };
    if (codecName.startsWith('avc1')) {
      config.avc = { format: 'annexb' };
    }

    this.encoder = encoder;
    encoder.configure(config);
    this.frameIndex = 0;
    this.running = true;

    const intervalMs = Math.round(1000 / sendFps);
    const keyframeEveryFrames = isScreen
      ? Math.max(4, sendFps * 4)
      : Math.max(5, sendFps * 3);

    const tick = () => {
      if (generation !== this.generation || !this.running || !this.videoEl || !this.canvas || !this.canvasCtx || !this.encoder) {
        return;
      }
      if (this.encoder.encodeQueueSize > 3) {
        return;
      }
      if (this.videoEl.readyState < 2) {
        return;
      }
      this.canvasCtx.drawImage(this.videoEl, 0, 0, encW, encH);
      const timestamp = Math.max(this.lastFrameTimestamp + 1, Math.round(performance.now() * 1000));
      this.lastFrameTimestamp = timestamp;
      this.captureSamples.set(timestamp, this.getSampleCount16k());
      // Realtime encoders may drop frames; do not retain their timestamps forever.
      if (this.captureSamples.size > 64) {
        this.captureSamples.delete(this.captureSamples.keys().next().value!);
      }
      const frame = new VideoFrame(this.canvas, {
        timestamp,
      });
      try {
        const keyFrame = this.frameIndex === 0 || this.frameIndex % keyframeEveryFrames === 0;
        this.encoder.encode(frame, { keyFrame });
        this.frameIndex += 1;
      } finally {
        frame.close();
      }
    };

    // Send first keyframe quickly
    tick();
    this.timerId = window.setInterval(() => {
      try {
        tick();
      } catch (err) {
        fail(err);
      }
    }, intervalMs);
    return stream;
  }

  private waitForStartup(delayMs: number, videoEl?: HTMLVideoElement): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        if (videoEl) videoEl.onloadedmetadata = null;
        if (this.cancelPendingWait === finish) this.cancelPendingWait = null;
        resolve();
      };
      const timer = setTimeout(finish, delayMs);
      this.cancelPendingWait = finish;
      if (videoEl) videoEl.onloadedmetadata = finish;
    });
  }

  public stop(): void {
    this.generation += 1;
    this.running = false;
    this.cancelPendingWait?.();
    this.captureSamples.clear();
    this.lastFrameTimestamp = -1;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.encoder) {
      try {
        if (this.encoder.state !== 'closed') {
          this.encoder.close();
        }
      } catch {
        // ignore
      }
      this.encoder = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      try {
        this.videoEl.pause();
      } catch {
        // ignore
      }
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.canvas = null;
    this.canvasCtx = null;
  }
}

function mapWebCodecsString(codec: string): string {
  const c = (codec || 'vp8').toLowerCase();
  if (c === 'vp9') return 'vp09.00.10.08';
  if (c === 'h264' || c === 'avc') return 'avc1.42001f';
  return 'vp8';
}

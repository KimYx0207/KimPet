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
          // Windows Media Foundation sometimes takes ~250ms to release a recently closed webcam
          const name = err instanceof DOMException ? err.name : '';
          if (name === 'NotReadableError' || name === 'AbortError') {
            await new Promise((r) => setTimeout(r, 350));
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

    this.stream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        this.stop();
        this.onEnded?.();
      };
    }

    const videoEl = document.createElement('video');
    videoEl.srcObject = stream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    await videoEl.play();
    this.videoEl = videoEl;

    // Wait briefly if metadata dimensions aren't populated yet
    if (videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      await new Promise<void>((resolve) => {
        videoEl.onloadedmetadata = () => resolve();
        setTimeout(resolve, 600);
      });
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
    if (this.canvasCtx) {
      this.canvasCtx.imageSmoothingEnabled = true;
      this.canvasCtx.imageSmoothingQuality = 'high';
    }

    const codecName = mapWebCodecsString(params.codec);
    const sendFps = isScreen
      ? Math.max(1, Math.min(params.fps || 2, 2))
      : Math.max(1, Math.min(params.fps || 3, 3));
    const serverBitrateBps = (params.bitrate_kbps || (isScreen ? 1800 : 600)) * 1000;
    const bitrate = isScreen
      ? Math.min(Math.max(serverBitrateBps, 1_200_000), 2_500_000)
      : Math.min(serverBitrateBps, 600_000);

    const encoder = new VideoEncoder({
      output: (chunk) => {
        if (!this.running) return;
        const payloadSize = chunk.byteLength;
        const packet = new Uint8Array(10 + payloadSize);
        packet[0] = this.tagByte;
        const dv = new DataView(packet.buffer);
        dv.setBigUint64(1, this.getSampleCount16k(), true);
        packet[9] = chunk.type === 'key' ? 0x01 : 0x00;
        chunk.copyTo(packet.subarray(10));
        this.onPacket(packet);
      },
      error: (err) => {
        console.error('[MossVideoStreamer] encoder error:', err);
      },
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

    encoder.configure(config);
    this.encoder = encoder;
    this.frameIndex = 0;
    this.running = true;

    const intervalMs = Math.round(1000 / sendFps);
    const keyframeEveryFrames = isScreen
      ? Math.max(4, sendFps * 4)
      : Math.max(5, sendFps * 3);

    const tick = () => {
      if (!this.running || !this.videoEl || !this.canvas || !this.canvasCtx || !this.encoder) {
        return;
      }
      if (this.encoder.encodeQueueSize > 3) {
        return;
      }
      if (this.videoEl.readyState < 2) {
        return;
      }
      this.canvasCtx.drawImage(this.videoEl, 0, 0, encW, encH);
      const frame = new VideoFrame(this.canvas, {
        timestamp: Math.round(performance.now() * 1000),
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
    this.timerId = window.setInterval(tick, intervalMs);
    return stream;
  }

  public stop(): void {
    this.running = false;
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

import { createMicrophoneWorkletSource, createPcmFrameResampler } from './pcmCapture';

/** Owns microphone devices and conversion; it has no transport or UI knowledge. */
export class MicrophoneCapture {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private worklet: AudioWorkletNode | null = null;
  private fallback: ScriptProcessorNode | null = null;
  private generation = 0;
  private started = false;
  private muted = false;

  constructor(private readonly onFrame: (pcm: Int16Array) => void) {}

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.worklet?.port.postMessage({ muted });
  }

  async start(sampleRate: number): Promise<boolean> {
    if (this.started) return false;
    this.started = true;
    const generation = ++this.generation;
    const isCurrent = () => generation === this.generation;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (!isCurrent()) {
        for (const track of stream.getTracks()) track.stop();
        return false;
      }
      this.stream = stream;
      const context = new AudioContext();
      this.context = context;
      if (context.state === 'suspended') await context.resume();
      if (!isCurrent()) return false;

      const source = context.createMediaStreamSource(stream);
      const zeroGain = context.createGain();
      zeroGain.gain.value = 0;
      let workletReady = false;
      if (context.audioWorklet) {
        const blobUrl = URL.createObjectURL(new Blob([createMicrophoneWorkletSource()], { type: 'application/javascript' }));
        try {
          await context.audioWorklet.addModule(blobUrl);
          if (!isCurrent()) return false;
          const worklet = new AudioWorkletNode(context, 'pcm-capture', { processorOptions: { sampleRate } });
          worklet.port.postMessage({ muted: this.muted });
          worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
            if (isCurrent()) this.onFrame(new Int16Array(event.data));
          };
          source.connect(worklet);
          worklet.connect(zeroGain);
          zeroGain.connect(context.destination);
          this.worklet = worklet;
          workletReady = true;
        } catch (error) {
          if (!isCurrent()) return false;
          console.warn('[MicrophoneCapture] AudioWorklet unavailable; using ScriptProcessor:', error);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
      }

      if (!workletReady) {
        const resampler = createPcmFrameResampler(context.sampleRate, sampleRate, this.onFrame);
        const processor = context.createScriptProcessor(2048, 1, 1);
        processor.onaudioprocess = (event) => {
          if (isCurrent()) resampler.process(event.inputBuffer.getChannelData(0), this.muted);
        };
        source.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(context.destination);
        this.fallback = processor;
      }
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      this.stop();
      throw error;
    }
  }

  stop(): void {
    this.generation += 1;
    this.started = false;
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.port.close();
      this.worklet.disconnect();
      this.worklet = null;
    }
    if (this.fallback) {
      this.fallback.onaudioprocess = null;
      this.fallback.disconnect();
      this.fallback = null;
    }
    if (this.context) {
      void this.context.close().catch(() => {});
      this.context = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
  }
}

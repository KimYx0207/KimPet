/** Stateful PCM conversion shared by AudioWorklet and its browser fallback. */
export function createPcmFrameResampler(inputRate: number, outputRate: number, onFrame: (frame: Int16Array) => void) {
  const ratio = inputRate / outputRate;
  let fractionalIndex = 0;
  const buffer = new Int16Array(Math.round(outputRate / 50));
  let position = 0;

  return { process(input: Float32Array, muted: boolean): void {
    while (fractionalIndex < input.length) {
      const index = Math.floor(fractionalIndex);
      const fraction = fractionalIndex - index;
      const first = input[index];
      const next = index + 1 < input.length ? input[index + 1] : first;
      const value = muted ? 0 : first + (next - first) * fraction;
      const sample = Math.max(-1, Math.min(1, value));
      buffer[position++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      if (position === buffer.length) {
        onFrame(new Int16Array(buffer));
        position = 0;
      }
      fractionalIndex += ratio;
    }
    fractionalIndex -= input.length;
  } };
}

// The worklet embeds the same compiled converter, so fixes to resampling apply
// equally to both paths. No imports or network URLs are needed under file://.
export function createMicrophoneWorkletSource(): string {
  return `
const createPcmFrameResampler = ${createPcmFrameResampler.toString()};
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.muted = false;
    this.resampler = createPcmFrameResampler(sampleRate, options.processorOptions.sampleRate, (frame) => {
      this.port.postMessage(frame.buffer, [frame.buffer]);
    });
    this.port.onmessage = (event) => {
      if (typeof event.data?.muted === 'boolean') this.muted = event.data.muted;
    };
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input?.length) this.resampler.process(input, this.muted);
    return true;
  }
}
registerProcessor('pcm-capture', PcmCaptureProcessor);
`;
}

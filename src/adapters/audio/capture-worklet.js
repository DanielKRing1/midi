/* Platform adapter: only batch mono PCM on the audio thread. No ML or storage. */
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(2048);
    this.used = 0;
    this.stopped = false;
    this.startFrame = 0;
    this.port.onmessage = (event) => {
      if (event.data.type === 'flush') {
        this.stopped = true;
        this.flush();
        this.port.postMessage({ type: 'flushed' });
      }
    };
  }

  flush() {
    if (!this.used) return;
    const samples = this.samples.slice(0, this.used);
    this.port.postMessage({ type: 'audio', samples, startFrame: this.startFrame, sampleRateHz: sampleRate }, [samples.buffer]);
    this.startFrame += this.used;
    this.used = 0;
  }

  process(inputs) {
    if (this.stopped) return false;
    const channels = inputs[0];
    if (!channels || !channels.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sample = 0;
      for (const channel of channels) sample += channel[i] || 0;
      this.samples[this.used++] = sample / channels.length;
      if (this.used === this.samples.length) this.flush();
    }
    return true;
  }
}

registerProcessor('midi-capture', CaptureProcessor);

import type { AudioSource } from '../../application/interfaces/audio-source';
import type { CaptureEvent } from '../../domain/audio';
import { CaptureBuffer } from './capture-buffer';
import workletUrl from './capture-worklet.js?url';

/** Adapter: browser microphone -> AudioSource. Owns devices; accepts no ML dependency. */
export class MicrophoneSource implements AudioSource {
  private active: {
    context: AudioContext;
    stream?: MediaStream;
    node?: AudioWorkletNode;
    buffer: CaptureBuffer;
    removeAbort: () => void;
    flushDone?: () => void;
    stopping: boolean;
    stopPromise?: Promise<void>;
  } | null = null;

  async start({ sourceId, signal }: { sourceId: string; signal: AbortSignal }): Promise<AsyncIterable<CaptureEvent>> {
    if (this.active) throw new Error('Microphone is already open.');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access needs HTTPS or localhost in a supported browser.');
    signal.throwIfAborted();
    const context = new AudioContext({ latencyHint: 'interactive' });
    const state: NonNullable<MicrophoneSource['active']> = { context, buffer: new CaptureBuffer(), removeAbort: () => {}, stopping: false };
    this.active = state;
    const abort = () => { void this.stopState(state).catch(() => {}); };
    signal.addEventListener('abort', abort, { once: true });
    state.removeAbort = () => signal.removeEventListener('abort', abort);
    try {
      await context.resume();
      signal.throwIfAborted();
      const request = navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
      state.stream = await new Promise<MediaStream>((resolve, reject) => {
        const cancel = () => reject(new DOMException('Microphone start canceled.', 'AbortError'));
        signal.addEventListener('abort', cancel, { once: true });
        request.then((stream) => {
          signal.removeEventListener('abort', cancel);
          if (signal.aborted || state.stopping) {
            stream.getTracks().forEach((track) => track.stop());
            reject(new DOMException('Microphone start canceled.', 'AbortError'));
          } else resolve(stream);
        }, (error: unknown) => { signal.removeEventListener('abort', cancel); reject(error); });
      });
      signal.throwIfAborted();
      await context.audioWorklet.addModule(workletUrl);
      signal.throwIfAborted();
      if (state.stopping) throw new DOMException('Microphone start canceled.', 'AbortError');
      const input = context.createMediaStreamSource(state.stream);
      state.node = new AudioWorkletNode(context, 'midi-capture');
      const muted = context.createGain();
      muted.gain.value = 0;
      state.node.port.onmessage = (message: MessageEvent<{
        type: string; samples?: Float32Array; startFrame?: number; sampleRateHz?: number;
      }>) => {
        const data = message.data;
        if (data.type === 'flushed') state.flushDone?.();
        if (data.type === 'audio' && data.samples && data.startFrame !== undefined && data.sampleRateHz) {
          state.buffer.push({ kind: 'audio', block: { sourceId, samples: data.samples, startFrame: data.startFrame, sampleRateHz: data.sampleRateHz } });
        }
      };
      state.node.onprocessorerror = () => state.buffer.close(new Error('Audio capture stopped unexpectedly. Please start again.'));
      state.stream.getTracks().forEach((track) => track.addEventListener('ended', () => {
        if (!state.stopping) state.buffer.close(new Error('The microphone disconnected.'));
      }));
      input.connect(state.node);
      state.node.connect(muted).connect(context.destination);
      context.onstatechange = () => {
        if (!state.stopping && context.state !== 'running') state.buffer.close(new Error('Audio was interrupted. Please start again.'));
      };
      return state.buffer;
    } catch (error) {
      state.buffer.close();
      await this.stopState(state).catch(() => {});
      throw error;
    }
  }

  async stop(): Promise<void> {
    const state = this.active;
    if (state) await this.stopState(state);
  }

  private stopState(state: NonNullable<MicrophoneSource['active']>): Promise<void> {
    if (state.stopPromise) return state.stopPromise;
    state.stopping = true;
    state.stopPromise = (async () => {
      let failure: Error | undefined;
      const remember = (error: unknown) => {
        failure ??= error instanceof Error ? error : new Error('Microphone cleanup failed.');
      };
      try {
        if (state.node && state.context.state === 'running') {
          // The worklet must still run to flush. It stops producing blocks before acknowledging.
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Could not finish capturing the last audio block.')), 1000);
            state.flushDone = () => { clearTimeout(timeout); resolve(); };
            state.node?.port.postMessage({ type: 'flush' });
          });
        }
      } catch (error) { remember(error); }
      finally {
        state.removeAbort();
        state.context.onstatechange = null;
        for (const track of state.stream?.getTracks() ?? []) {
          try { track.stop(); } catch (error) { remember(error); }
        }
        try { state.node?.disconnect(); } catch (error) { remember(error); }
        try { state.node?.port.close(); } catch (error) { remember(error); }
        try { if (state.context.state !== 'closed') await state.context.close(); }
        catch (error) { remember(error); }
        state.buffer.close(failure);
        if (this.active === state) this.active = null;
      }
      if (failure) throw failure;
    })();
    return state.stopPromise;
  }
}

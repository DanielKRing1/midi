/** Model: visible interval on the source audio's frame clock. */
export interface WaveformViewport { low: number; high: number }
/** Model: current editor limits and interaction state. */
export interface WaveformZoomState { view: WaveformViewport; total: number; minimum: number; disabled: boolean; trimming: boolean }
/** Model: injected editor operations; zoom implementations never receive sample-edit commands. */
export interface WaveformZoomContext {
  read(): WaveformZoomState;
  write(view: WaveformViewport): void;
  endTrim(): void;
}
/** UI interface: install one zoom gesture on a waveform; returned cleanup removes all listeners. */
export interface WaveformZoomGesture {
  attach(element: HTMLElement, context: WaveformZoomContext): () => void;
}

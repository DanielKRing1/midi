import type { WaveformZoomContext, WaveformZoomGesture } from '../interfaces/waveform-zoom-gesture';

/** Shared internal algorithm: keep a source-frame anchor under a viewport fraction. */
function navigate(context: WaveformZoomContext, requestedSpan: number, anchor: number, fraction: number) {
  const { total, minimum } = context.read();
  const span = Math.max(minimum, Math.min(total, requestedSpan));
  const low = Math.max(0, Math.min(total - span, anchor - fraction * span));
  context.write({ low, high: low + span });
}
function wheelListener(element: HTMLElement, context: WaveformZoomContext, pinch: boolean) {
  const wheel = (event: WheelEvent) => {
    const state = context.read();
    if (event.ctrlKey !== pinch || state.disabled) return;
    const horizontal = !pinch && (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY));
    const delta = horizontal ? event.deltaX || event.deltaY : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    // A wheel event cannot change the scale underneath an active endpoint drag.
    if (state.trimming || event.buttons) return;
    const bounds = element.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const span = state.view.high - state.view.low;
    if (horizontal) {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.width : 1;
      navigate(context, span, state.view.low + delta * unit * span / Math.max(1, bounds.width), 0);
      return;
    }
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1);
    navigate(context, span * Math.exp(Math.max(-1, Math.min(1, pixels * .003))), state.view.low + fraction * span, fraction);
  };
  element.addEventListener('wheel', wheel, { passive: false });
  return () => element.removeEventListener('wheel', wheel);
}
/** UI adapter: ordinary wheel/trackpad scroll zooms around the pointer. */
export class MouseWheelZoom implements WaveformZoomGesture {
  attach(element: HTMLElement, context: WaveformZoomContext) { return wheelListener(element, context, false); }
}
/** UI adapter: browsers encode trackpad pinch as Ctrl+wheel (also supports physical Ctrl+wheel). */
export class TrackpadPinchZoom implements WaveformZoomGesture {
  attach(element: HTMLElement, context: WaveformZoomContext) { return wheelListener(element, context, true); }
}
/** UI adapter: two touches zoom/pan; all fingers must lift before trimming can resume. */
export class TouchPinchZoom implements WaveformZoomGesture {
  attach(element: HTMLElement, context: WaveformZoomContext) {
    const touches = new Map<number, number>();
    let pinch: { distance: number; span: number; anchor: number } | null = null, navigating = false;
    const clear = () => { touches.clear(); pinch = null; navigating = false; };
    const down = (event: PointerEvent) => {
      const state = context.read();
      if (state.disabled || event.pointerType !== 'touch') return;
      touches.set(event.pointerId, event.clientX);
      if (touches.size < 2 && !navigating) return;
      event.preventDefault(); event.stopPropagation(); context.endTrim(); navigating = true;
      element.setPointerCapture(event.pointerId);
      const [a, b] = [...touches.values()];
      if (a === undefined || b === undefined) return;
      const bounds = element.getBoundingClientRect(), span = state.view.high - state.view.low;
      pinch = { distance: Math.max(1, Math.abs(b - a)), span, anchor: state.view.low + ((a + b) / 2 - bounds.left) / bounds.width * span };
    };
    const move = (event: PointerEvent) => {
      if (touches.has(event.pointerId)) touches.set(event.pointerId, event.clientX);
      if (!navigating) return;
      event.preventDefault(); event.stopPropagation();
      const [a, b] = [...touches.values()];
      if (context.read().disabled || !pinch || a === undefined || b === undefined) return;
      const bounds = element.getBoundingClientRect();
      navigate(context, pinch.span * pinch.distance / Math.max(1, Math.abs(b - a)), pinch.anchor, ((a + b) / 2 - bounds.left) / bounds.width);
    };
    const end = (event: PointerEvent) => {
      touches.delete(event.pointerId);
      if (!navigating) return;
      event.stopPropagation(); pinch = null;
      if (!touches.size) navigating = false;
    };
    element.addEventListener('pointerdown', down, true); element.addEventListener('pointermove', move, true);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(name, end as EventListener, true);
    window.addEventListener('blur', clear);
    return () => {
      element.removeEventListener('pointerdown', down, true); element.removeEventListener('pointermove', move, true);
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) element.removeEventListener(name, end as EventListener, true);
      window.removeEventListener('blur', clear); clear();
    };
  }
}

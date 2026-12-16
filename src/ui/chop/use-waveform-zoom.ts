import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { WaveformZoomContext, WaveformZoomGesture } from '../interfaces/waveform-zoom-gesture';
import { MouseWheelZoom, TouchPinchZoom, TrackpadPinchZoom } from './waveform-zoom-gestures';

// UI composition: one contract, three independently replaceable gesture adapters.
const gestures: readonly WaveformZoomGesture[] = [new TouchPinchZoom(), new MouseWheelZoom(), new TrackpadPinchZoom()];
export function useWaveformZoom(element: RefObject<HTMLElement | null>, context: WaveformZoomContext) {
  const current = useRef(context);
  useLayoutEffect(() => { current.current = context; });
  useEffect(() => {
    if (!element.current) return;
    const bridge: WaveformZoomContext = {
      read: () => current.current.read(), write: view => current.current.write(view), endTrim: () => current.current.endTrim(),
    };
    const cleanup = gestures.map(gesture => gesture.attach(element.current!, bridge));
    return () => cleanup.forEach(dispose => dispose());
  }, [element]);
}

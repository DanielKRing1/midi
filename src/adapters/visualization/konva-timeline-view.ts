import Konva from 'konva';
import type {
  TimelineCallbacks,
  TimelineSnapshot,
  TimelineView,
  TimelineViewport,
} from '../../ui/interfaces/timeline-view';
import { panViewport, projectNote, zoomViewport } from './timeline-projection';

const LEFT = 46;
const TOP = 24;
const PITCH_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** Model: pointer coordinates and movement used only for viewport interaction. */
interface PointerPosition {
  x: number;
  y: number;
}

/** Adapter: renders canonical notes using Konva's public scene and event APIs. */
export class KonvaTimelineView implements TimelineView {
  private stage: Konva.Stage | undefined;
  private layer: Konva.Layer | undefined;
  private container: HTMLElement | undefined;
  private drawingContainer: HTMLDivElement | undefined;
  private observer: ResizeObserver | undefined;
  private events: AbortController | undefined;
  private callbacks: TimelineCallbacks | undefined;
  private snapshot: TimelineSnapshot | undefined;
  private viewport: TimelineViewport | undefined;
  private pointers = new Map<number, PointerPosition>();
  private gestureOrigin: PointerPosition | undefined;
  private didDrag = false;
  private oldTouchAction = '';

  mount(container: HTMLElement, callbacks: TimelineCallbacks): void {
    if (this.stage) throw new Error('Timeline view is already mounted.');
    this.container = container;
    this.callbacks = callbacks;
    this.oldTouchAction = container.style.touchAction;
    container.style.touchAction = 'none';
    this.drawingContainer = container.ownerDocument.createElement('div');
    container.append(this.drawingContainer);
    this.stage = new Konva.Stage({
      container: this.drawingContainer,
      width: Math.max(1, container.clientWidth),
      height: Math.max(180, container.clientHeight || 320),
    });
    this.layer = new Konva.Layer();
    this.stage.add(this.layer);
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    container.addEventListener('pointerdown', this.onPointerDown, options);
    container.addEventListener('pointermove', this.onPointerMove, options);
    container.addEventListener('pointerup', this.onPointerUp, options);
    container.addEventListener('pointercancel', this.onPointerCancel, options);
    container.addEventListener('wheel', this.onWheel, { ...options, passive: false });
    this.observer = new ResizeObserver(() => {
      this.stage?.size({
        width: Math.max(1, container.clientWidth),
        height: Math.max(180, container.clientHeight || 320),
      });
      this.draw();
    });
    this.observer.observe(container);
    this.draw();
  }

  update(snapshot: TimelineSnapshot): void {
    const { viewport } = snapshot;
    if (
      !Number.isFinite(viewport.startSeconds) ||
      !Number.isFinite(viewport.endSeconds) ||
      viewport.startSeconds < 0 ||
      viewport.endSeconds <= viewport.startSeconds ||
      !Number.isInteger(viewport.minPitch) ||
      !Number.isInteger(viewport.maxPitch) ||
      viewport.minPitch < 0 || viewport.maxPitch > 127 ||
      viewport.maxPitch < viewport.minPitch
    ) throw new Error('Timeline viewport is invalid.');
    this.snapshot = snapshot;
    this.viewport = viewport;
    this.draw();
  }

  dispose(): void {
    this.events?.abort();
    this.observer?.disconnect();
    for (const pointerId of this.pointers.keys()) {
      if (this.container?.hasPointerCapture(pointerId)) this.container.releasePointerCapture(pointerId);
    }
    this.stage?.destroy();
    this.drawingContainer?.remove();
    if (this.container) this.container.style.touchAction = this.oldTouchAction;
    this.stage = undefined;
    this.layer = undefined;
    this.container = undefined;
    this.drawingContainer = undefined;
    this.observer = undefined;
    this.events = undefined;
    this.callbacks = undefined;
    this.snapshot = undefined;
    this.viewport = undefined;
    this.pointers.clear();
    this.gestureOrigin = undefined;
  }

  private draw(): void {
    const { stage, layer, snapshot, viewport } = this;
    if (!stage || !layer || !snapshot || !viewport) return;
    layer.destroyChildren();
    const width = Math.max(1, stage.width() - LEFT);
    const height = Math.max(1, stage.height() - TOP);
    const pitchHeight = height / (viewport.maxPitch - viewport.minPitch + 1);
    const duration = viewport.endSeconds - viewport.startSeconds;
    layer.add(new Konva.Rect({ width: stage.width(), height: stage.height(), fill: '#121b2b', listening: false }));

    for (let pitch = viewport.minPitch; pitch <= viewport.maxPitch; pitch += 1) {
      const y = TOP + (viewport.maxPitch - pitch) * pitchHeight;
      const dark = [1, 3, 6, 8, 10].includes(pitch % 12);
      layer.add(new Konva.Rect({ x: LEFT, y, width, height: pitchHeight, fill: dark ? '#152033' : '#1c293d', listening: false }));
      if (!dark && (pitch % 12 === 0 || pitchHeight >= 11)) {
        layer.add(new Konva.Text({
          x: 4, y, width: LEFT - 10, height: pitchHeight,
          text: `${PITCH_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`,
          fontSize: Math.min(11, pitchHeight - 1), verticalAlign: 'middle',
          fill: dark ? '#91a3bf' : '#d5deed', listening: false,
        }));
      }
    }

    const step = duration > 30 ? 10 : duration > 12 ? 5 : duration > 5 ? 2 : duration > 2 ? 1 : 0.25;
    for (let time = Math.ceil(viewport.startSeconds / step) * step; time <= viewport.endSeconds; time += step) {
      const x = LEFT + (time - viewport.startSeconds) / duration * width;
      layer.add(new Konva.Line({ points: [x, TOP, x, stage.height()], stroke: '#30415c', strokeWidth: 1, listening: false }));
      layer.add(new Konva.Text({ x: x + 3, y: 4, text: `${Number(time.toFixed(2))}s`, fontSize: 11, fill: '#9eafc9', listening: false }));
    }

    const notesGroup = new Konva.Group({ x: LEFT, y: TOP, clipX: 0, clipY: 0, clipWidth: width, clipHeight: height });
    for (const note of snapshot.notes) {
      const rect = projectNote(note, viewport, width, height, snapshot.currentTimeSeconds);
      if (!rect) continue;
      notesGroup.add(new Konva.Rect({
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        fill: note.status === 'provisional' ? '#b197fc' : '#56dfc1',
        opacity: note.status === 'provisional' ? 0.7 : 1,
        stroke: snapshot.selectedNoteId === note.id ? '#ffffff' : undefined,
        strokeWidth: snapshot.selectedNoteId === note.id ? 2 : 0,
        cornerRadius: 2,
        noteId: note.id,
      }));
      const label = `${PITCH_NAMES[note.midiPitch % 12]}${Math.floor(note.midiPitch / 12) - 1}`;
      if (rect.height >= 10 && rect.width >= label.length * 6 + 8) {
        notesGroup.add(new Konva.Text({
          x: rect.x + 4, y: rect.y, width: rect.width - 8, height: rect.height,
          text: label, fontSize: 10, verticalAlign: 'middle',
          fill: '#12282e', listening: false,
        }));
      }
    }
    layer.add(notesGroup);
    const timeX = LEFT + (snapshot.currentTimeSeconds - viewport.startSeconds) / duration * width;
    if (timeX >= LEFT && timeX <= stage.width()) {
      layer.add(new Konva.Line({ points: [timeX, TOP, timeX, stage.height()], stroke: '#ffcc80', strokeWidth: 2, listening: false }));
    }
    // Synchronous draw keeps the hit graph current for a tap after an update.
    layer.draw();
  }

  private position(event: PointerEvent | WheelEvent): PointerPosition {
    const bounds = this.container!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  private changeViewport(viewport: TimelineViewport): void {
    this.viewport = viewport;
    this.draw();
    this.callbacks?.onViewportChange(viewport);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.viewport) return;
    const point = this.position(event);
    this.pointers.set(event.pointerId, point);
    this.container?.setPointerCapture(event.pointerId);
    if (this.pointers.size === 1) {
      this.gestureOrigin = point;
      this.didDrag = false;
    } else this.didDrag = true;
  };

  private onPointerMove = (event: PointerEvent): void => {
    const previous = this.pointers.get(event.pointerId);
    const viewport = this.viewport;
    if (!previous || !viewport || !this.stage) return;
    const point = this.position(event);
    const other = [...this.pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
    this.pointers.set(event.pointerId, point);
    const width = Math.max(1, this.stage.width() - LEFT);
    if (other) {
      const oldDistance = Math.hypot(previous.x - other.x, previous.y - other.y);
      const newDistance = Math.hypot(point.x - other.x, point.y - other.y);
      if (oldDistance > 2 && newDistance > 2) {
        const anchor = ((previous.x + other.x) / 2 - LEFT) / width;
        const zoomed = zoomViewport(viewport, oldDistance / newDistance, anchor);
        const pan = -(point.x - previous.x) / 2 / width * (zoomed.endSeconds - zoomed.startSeconds);
        this.changeViewport(panViewport(zoomed, pan));
      }
      this.didDrag = true;
    } else {
      const origin = this.gestureOrigin;
      if (origin && Math.hypot(point.x - origin.x, point.y - origin.y) > 5) this.didDrag = true;
      if (this.didDrag) {
        this.changeViewport(panViewport(viewport, -(point.x - previous.x) / width * (viewport.endSeconds - viewport.startSeconds)));
      }
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.pointers.has(event.pointerId)) return;
    if (!this.didDrag && this.pointers.size === 1) {
      const shape = this.stage?.getIntersection(this.position(event));
      const noteId: unknown = shape?.getAttr('noteId');
      this.callbacks?.onNoteSelect(typeof noteId === 'string' ? noteId : null);
    }
    this.pointers.delete(event.pointerId);
    if (this.container?.hasPointerCapture(event.pointerId)) this.container.releasePointerCapture(event.pointerId);
    if (this.pointers.size === 0) this.gestureOrigin = undefined;
  };

  private onPointerCancel = (event: PointerEvent): void => {
    this.didDrag = true;
    this.pointers.delete(event.pointerId);
    if (this.pointers.size === 0) this.gestureOrigin = undefined;
  };

  private onWheel = (event: WheelEvent): void => {
    if (!this.viewport || !this.stage) return;
    event.preventDefault();
    const width = Math.max(1, this.stage.width() - LEFT);
    const deltaScale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.stage.height() : 1;
    const delta = event.deltaY * deltaScale;
    if (event.ctrlKey || event.metaKey) {
      const point = this.position(event);
      this.changeViewport(zoomViewport(this.viewport, Math.exp(Math.max(-1, Math.min(1, delta * 0.005))), (point.x - LEFT) / width));
    } else {
      const horizontal = event.deltaX ? event.deltaX * deltaScale : delta;
      this.changeViewport(panViewport(this.viewport, horizontal / width * (this.viewport.endSeconds - this.viewport.startSeconds)));
    }
  };
}

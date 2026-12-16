import { useDragPreview } from './use-drag-preview';
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';
import type { ChopController } from '../../application/services/chop-controller';

/** UI adapter: audition gestures are separate from reorder gestures; both support touch pointers. */
export function useSampleAudition(controller: ChopController, disabled: boolean) {
  const held = useRef<{ pointer: number | null; sample: string; pressedAt: number; globalSpace?: boolean } | null>(null);
  const finish = useCallback((cancel = false) => {
    if (!held.current) return;
    const wasHeld = performance.now() - held.current.pressedAt >= 200;
    held.current = null;
    if (cancel || wasHeld) controller.stop(); else controller.releaseAudition();
  }, [controller]);
  useEffect(() => {
    const cancel = () => { if (held.current) { held.current = null; controller.stop(); } };
    const hide = () => { if (document.hidden) cancel(); };
    if (disabled) cancel();
    window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); document.addEventListener('visibilitychange', hide);
    return () => { cancel(); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); document.removeEventListener('visibilitychange', hide); };
  }, [controller, disabled]);
  useEffect(() => {
    const isSpace = (event: KeyboardEvent) => event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar';
    const down = (event: KeyboardEvent) => {
      if (!isSpace(event) || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || disabled) return;
      const target = event.target;
      // Modify tools keep focus for arrow keys and Enter while Space auditions the sample.
      const auditionTool = target instanceof Element && target.closest('[data-sample-shortcuts] button, input[type="range"], [role="slider"], a[href]');
      if (!auditionTool && target instanceof Element && (target.closest('input, textarea, select, button, a, [role="button"], [role="slider"], [role="checkbox"], [role="textbox"], [role="combobox"], [role="menuitem"]') || (target instanceof HTMLElement && target.isContentEditable))) return;
      const state = controller.snapshot(), sample = state.selectedId;
      if (!sample || !state.slices.some(slice => slice.id === sample)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat || held.current) return;
      held.current = { pointer: null, sample, pressedAt: performance.now(), globalSpace: true };
      void controller.audition(sample, true);
    };
    const up = (event: KeyboardEvent) => {
      if (!isSpace(event) || !held.current?.globalSpace) return;
      event.preventDefault(); event.stopPropagation(); finish();
    };
    window.addEventListener('keydown', down, true); window.addEventListener('keyup', up, true);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); };
  }, [controller, disabled, finish]);
  return (sample: string): ButtonHTMLAttributes<HTMLButtonElement> => ({
    onPointerDown: event => {
      if (disabled || event.button !== 0 || held.current) return;
      event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
      held.current = { pointer: event.pointerId, sample, pressedAt: performance.now() }; void controller.audition(sample, true);
    },
    onPointerMove: event => {
      if (held.current?.pointer !== event.pointerId) return;
      if (!event.buttons) { finish(); return; }
      const pad = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('button[data-sample-id][data-playback-mode]');
      const next = pad?.dataset.sampleId;
      if (next && !pad?.disabled && next !== held.current.sample) { held.current.sample = next; void controller.audition(next, true); }
    },
    onPointerUp: () => finish(), onPointerCancel: () => finish(true), onLostPointerCapture: () => finish(true),
    onKeyDown: event => { if ([' ', 'Enter'].includes(event.key)) { event.preventDefault(); if (!event.repeat && !held.current && !disabled) { held.current = { pointer: null, sample, pressedAt: performance.now() }; void controller.audition(sample, true); } } },
    onKeyUp: event => { if ([' ', 'Enter'].includes(event.key)) { event.preventDefault(); finish(); } },
    onBlur: () => finish(true), onContextMenu: event => event.preventDefault(),
    onClick: event => { if (!disabled && event.detail === 0 && !held.current) void controller.audition(sample); },
  });
}

/** UI adapter: dedicated reorder handles, scoped to one list; keyboard Space then arrows then Enter. */
export function useSampleReorder(group: string, count: number, move: (from: number, to: number) => void, disabled = false) {
  const { start: startPreview, move: movePreview, clear: clearPreview } = useDragPreview();
  const drag = useRef<{ from: number; to: number; pointer: number | null } | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const finish = (commit: boolean) => {
    const current = drag.current; drag.current = null; clearPreview(); setTarget(null);
    if (commit && current && current.from !== current.to) move(current.from, current.to);
  };
  useEffect(() => {
    const cancel = () => { drag.current = null; clearPreview(); setTarget(null); };
    const hide = () => { if (document.hidden) cancel(); };
    if (disabled) cancel();
    window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); document.addEventListener('visibilitychange', hide);
    return () => { drag.current = null; clearPreview(); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); document.removeEventListener('visibilitychange', hide); };
  }, [disabled, clearPreview]);
  const handle = (index: number): ButtonHTMLAttributes<HTMLButtonElement> => ({
    'aria-label': `Reorder ${group} item ${index + 1}`,
    'aria-pressed': drag.current?.from === index,
    onPointerDown: event => {
      if (disabled || event.button !== 0 || drag.current) return;
      event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { from: index, to: index, pointer: event.pointerId }; setTarget(index);
      const source = event.currentTarget.closest<HTMLElement>('[data-sort-group]');
      if (source) startPreview(source, event.clientX, event.clientY);
    },
    onPointerMove: event => {
      if (drag.current?.pointer !== event.pointerId) return;
      if (!event.buttons) { finish(false); return; }
      const list = event.currentTarget.closest('[data-sort-list]');
      if (list instanceof HTMLElement) {
        const bounds = list.getBoundingClientRect();
        if (event.clientY < bounds.top + 36) list.scrollTop -= 18;
        else if (event.clientY > bounds.bottom - 36) list.scrollTop += 18;
      }
      const to = movePreview(event.clientX, event.clientY);
      if (to !== null && to >= 0 && to < count) { drag.current.to = to; setTarget(to); }
    },
    onPointerUp: event => { if (drag.current?.pointer === event.pointerId) finish(true); },
    onPointerCancel: event => { if (drag.current?.pointer === event.pointerId) finish(false); },
    onLostPointerCapture: event => { if (drag.current?.pointer === event.pointerId) finish(false); },
    onKeyDown: event => {
      if (event.key === 'Escape') { finish(false); return; }
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        if (drag.current) finish(true); else { drag.current = { from: index, to: index, pointer: null }; setTarget(index); }
      } else if (drag.current?.pointer === null && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault(); const to = Math.max(0, Math.min(count - 1, drag.current.to + (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1)));
        drag.current.to = to; setTarget(to);
      }
    }, onBlur: () => finish(false),
  });
  return { target: drag.current?.pointer === null ? target : null, handle };
}

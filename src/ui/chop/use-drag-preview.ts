import { useCallback, useEffect, useRef } from 'react';
import styles from './drag-preview.module.css';

/** Internal UI model: an original grid slot in scroll-content coordinates. */
interface DragSlot { element: HTMLElement; left: number; top: number; width: number; height: number; transform: string }
/** UI adapter: the held pad follows the pointer; neighbors slide around a destination gap.
 * Uses original slots for hit testing so animated elements cannot make the target oscillate.
 * This is transient presentation only; the controller commits sample order on release.
 */
export function useDragPreview() {
  const current = useRef<{
    preview: HTMLElement; gap: HTMLElement; source: HTMLElement; list: HTMLElement;
    slots: DragSlot[]; from: number; to: number; offsetX: number; offsetY: number;
  } | null>(null);
  const clear = useCallback(() => {
    const held = current.current; current.current = null;
    if (!held) return;
    held.preview.remove(); held.gap.remove(); held.source.removeAttribute('data-dragging');
    for (const slot of held.slots) {
      slot.element.removeAttribute('data-drag-shift');
      slot.element.style.transform = slot.transform;
    }
  }, []);
  useEffect(() => clear, [clear]);
  const arrange = (to: number) => {
    const held = current.current; if (!held) return;
    held.to = to;
    const target = held.slots[to]!;
    Object.assign(held.gap.style, { left: `${target.left}px`, top: `${target.top}px`, width: `${target.width}px`, height: `${target.height}px` });
    held.slots.forEach((slot, index) => {
      if (index === held.from) return;
      const position = held.from < to && index > held.from && index <= to ? index - 1
        : held.from > to && index >= to && index < held.from ? index + 1 : index;
      const destination = held.slots[position]!;
      slot.element.style.transform = position === index ? slot.transform
        : `translate(${destination.left - slot.left}px, ${destination.top - slot.top}px)`;
    });
  };
  const move = (x: number, y: number): number | null => {
    const held = current.current; if (!held) return null;
    held.preview.style.transform = `translate3d(${x - held.offsetX}px, ${y - held.offsetY}px, 0)`;
    const bounds = held.list.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    const localX = x - bounds.left - held.list.clientLeft + held.list.scrollLeft;
    const localY = y - bounds.top - held.list.clientTop + held.list.scrollTop;
    let closest = held.to, distance = Infinity;
    held.slots.forEach((slot, index) => {
      const next = (localX - slot.left - slot.width / 2) ** 2 + (localY - slot.top - slot.height / 2) ** 2;
      if (next < distance) { closest = index; distance = next; }
    });
    if (closest !== held.to) arrange(closest);
    return closest;
  };
  const start = (source: HTMLElement, x: number, y: number) => {
    clear();
    const list = source.closest<HTMLElement>('[data-sort-list]'); if (!list) return;
    const listBounds = list.getBoundingClientRect();
    const slots = Array.from(list.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute('data-sort-index')).map(element => {
      const bounds = element.getBoundingClientRect();
      return { element, left: bounds.left - listBounds.left - list.clientLeft + list.scrollLeft,
        top: bounds.top - listBounds.top - list.clientTop + list.scrollTop, width: bounds.width, height: bounds.height, transform: element.style.transform };
    });
    const from = slots.findIndex(slot => slot.element === source); if (from < 0) return;
    const visual = source.querySelector<HTMLElement>('article') ?? source;
    const bounds = visual.getBoundingClientRect();
    const preview = document.createElement('div');
    preview.className = styles.preview!; preview.dataset.dragPreview = 'true';
    preview.inert = true; preview.setAttribute('aria-hidden', 'true');
    preview.style.width = `${bounds.width}px`;
    const copy = visual.cloneNode(true) as HTMLElement;
    for (const element of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
      element.removeAttribute('id'); element.removeAttribute('data-sort-group');
      element.removeAttribute('data-sort-index'); element.removeAttribute('data-sample-id');
    }
    preview.append(copy);
    (source.closest('[data-drag-surface]') ?? document.body).append(preview);
    const gap = document.createElement('div');
    gap.className = styles.gap!; gap.dataset.dragGap = 'true'; gap.inert = true; gap.setAttribute('aria-hidden', 'true');
    gap.textContent = 'Drop here'; list.append(gap);
    source.setAttribute('data-dragging', 'true');
    for (const slot of slots) slot.element.setAttribute('data-drag-shift', 'true');
    current.current = { preview, gap, source, list, slots, from, to: from, offsetX: x - bounds.left, offsetY: y - bounds.top };
    arrange(from); move(x, y);
  };
  return { start, move, clear };
}

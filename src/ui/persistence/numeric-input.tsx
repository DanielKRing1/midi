import { useId, useRef, useState } from 'react';
import styles from './numeric-input.module.css';

/** A numeric value is committed when typing ends; the steppers commit immediately. */
export function NumericInput({ label, caption = label, value, min, max, step = 'any', disabled, onChange }: {
  label: string; caption?: string; value: number; min?: number; max?: number; step?: number | 'any';
  disabled?: boolean; onChange: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const increment = step === 'any' ? 1 : step;
  const parse = (text: string): number | null => {
    const normalized = text.trim().replace(',', '.');
    if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && (min === undefined || parsed >= min) && (max === undefined || parsed <= max) ? parsed : null;
  };
  const from = draft === null ? value : parse(draft) ?? value;
  const nextValue = (direction: -1 | 1) => Math.max(min ?? -Infinity, Math.min(max ?? Infinity,
    Number((from + direction * increment).toFixed(12))));
  const nudge = (direction: -1 | 1) => {
    const next = nextValue(direction);
    setDraft(null);
    if (next !== value) onChange(next);
  };
  return <div data-numeric-field={label} className={styles.field}>
    <label htmlFor={id}>{caption}</label>
    <input id={id} aria-label={label} type="text" inputMode="decimal" disabled={disabled} value={draft ?? String(value)}
      onFocus={() => { cancelled.current = false; setDraft(String(value)); }}
      onChange={event => setDraft(event.target.value)}
      onBlur={event => {
        const parsed = parse(event.currentTarget.value);
        if (!cancelled.current && parsed !== null && parsed !== value) onChange(parsed);
        setDraft(null);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation(); cancelled.current = true; event.currentTarget.blur();
        } else if (event.key === 'Enter') {
          event.preventDefault(); event.currentTarget.blur();
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          setDraft(String(nextValue(event.key === 'ArrowUp' ? 1 : -1)));
        }
      }} />
    <div className={styles.steppers} role="group" aria-label={`${label} adjustment`}>
      <button type="button" aria-label={`Decrease ${label}`} title={`−${increment}`} disabled={disabled || nextValue(-1) === from}
        onPointerDown={event => event.preventDefault()} onClick={() => nudge(-1)}>−</button>
      <button type="button" aria-label={`Increase ${label}`} title={`+${increment}`} disabled={disabled || nextValue(1) === from}
        onPointerDown={event => event.preventDefault()} onClick={() => nudge(1)}>+</button>
    </div>
  </div>;
}

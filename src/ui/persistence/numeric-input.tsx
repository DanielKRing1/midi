import { useRef, useState } from 'react';

/** A numeric value is committed only when editing ends. Keep the exact typed string,
 * including empty text, a trailing decimal, and partial negative numbers, while focused.
 */
export function NumericInput({ label, value, min, max, step = 'any', disabled, onChange }: {
  label: string; value: number; min?: number; max?: number; step?: number | 'any';
  disabled?: boolean; onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const parse = (text: string): number | null => {
    const normalized = text.trim().replace(',', '.');
    if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && (min === undefined || parsed >= min) && (max === undefined || parsed <= max) ? parsed : null;
  };
  return <input aria-label={label} type="text" inputMode="decimal" disabled={disabled} value={draft ?? String(value)}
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
        const from = parse(event.currentTarget.value) ?? value;
        const next = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, from + (event.key === 'ArrowUp' ? 1 : -1) * (step === 'any' ? 1 : step)));
        setDraft(String(next));
      }
    }} />;
}

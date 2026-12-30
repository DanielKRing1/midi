import { useRef } from 'react';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { useWorkspaceState } from '../persistence/workspace-state';

/** UI adapter: numeric editing with persisted empty/partial drafts and canonical leading digits. */
export function NumberField({ persistence, field, label, value, min, max, step = 'any', disabled, onChange, commitOnBlur = false }: {
  persistence: WorkspacePersistence; field: string; label: string; value: number; min?: number; max?: number;
  step?: number | 'any'; disabled?: boolean; onChange: (value: number) => void; commitOnBlur?: boolean;
}) {
  const [draft, setDraft] = useWorkspaceState(persistence, `chop.number.${field}`, { text: String(value), source: value });
  const text = draft.source === value ? draft.text : String(value);
  const cancelled = useRef(false);
  const parse = (next: string) => {
    const parsed = Number(next);
    return next !== '' && next !== '-' && next !== '.' && Number.isFinite(parsed)
      && (min === undefined || parsed >= min) && (max === undefined || parsed <= max) ? parsed : null;
  };
  return <label>{label}<input aria-label={label} type="text" inputMode="decimal" disabled={disabled} value={text}
    onChange={event => {
      const next = event.target.value.replace(/^(-?)0+(?=\d)/, '$1');
      if (!/^-?\d*\.?\d*$/.test(next)) return;
      const parsed = parse(next);
      setDraft({ text: next, source: !commitOnBlur && parsed !== null ? parsed : value });
      if (!commitOnBlur && parsed !== null) onChange(parsed);
    }}
    onFocus={() => { cancelled.current = false; }}
    onBlur={event => {
      const parsed = parse(event.currentTarget.value);
      if (commitOnBlur && !cancelled.current && parsed !== null && parsed !== value) onChange(parsed);
      setDraft({ text: String(value), source: value });
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && commitOnBlur) cancelled.current = true;
      if (event.key === 'Enter') event.currentTarget.blur();
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const next = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, value + (event.key === 'ArrowUp' ? 1 : -1) * (step === 'any' ? 1 : step)));
        onChange(next); setDraft({ text: String(next), source: next });
      }
    }} /></label>;
}

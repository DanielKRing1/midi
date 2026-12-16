import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { NumberField } from './number-field';
import styles from './modification-control.module.css';

/** UI adapter: one modification value, shared by a visual slider and a precise persisted input.
 * Emits a single edit transaction per drag or keyboard gesture; owns no sample state.
 */
export function ModificationControl({ persistence, field, name, label, description, value, min, max, neutral, logarithmic = false, low, high, disabled, onChange, onBegin, onEnd }: {
  persistence: WorkspacePersistence; field: string; name: string; label: string; description: string;
  value: number; min: number; max: number; neutral: number; logarithmic?: boolean; low: string; high: string;
  disabled: boolean; onChange: (value: number) => void; onBegin: () => void; onEnd: (cancel?: boolean) => void;
}) {
  const toSlider = (n: number) => logarithmic ? Math.log2(n / neutral) : n;
  const change = (n: number) => onChange(logarithmic ? Number((neutral * 2 ** n).toFixed(2)) : n);
  return <div className={styles.control} data-modification={name}>
    <div className={styles.heading}>
      <div><strong>{name}</strong><small>{description}</small></div>
      <div onFocusCapture={onBegin} onBlurCapture={() => onEnd()} onKeyDownCapture={event => {
        if (event.key === 'Escape') { event.stopPropagation(); onEnd(true); (event.target as HTMLElement).blur(); }
      }}><NumberField persistence={persistence} field={field} label={label} value={value} min={min} max={max} disabled={disabled} onChange={onChange} /></div>
    </div>
    <div className={styles.track}>
      <span className={styles.center} aria-hidden="true" />
      <input type="range" aria-label={`${name} slider`} aria-valuetext={`${value} ${label.split(' · ')[1]}`} min={toSlider(min)} max={toSlider(max)} step={logarithmic ? .01 : 1} value={toSlider(value)} disabled={disabled}
        onPointerDown={event => { event.currentTarget.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId); onBegin(); }}
        onPointerUp={() => onEnd()} onPointerCancel={() => onEnd(true)} onLostPointerCapture={() => onEnd()} onBlur={() => onEnd()}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onEnd(true); } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) onBegin(); }}
        onKeyUp={() => onEnd()} onChange={event => change(Number(event.target.value))} />
    </div>
    <div className={styles.legend}><span>{low}</span><button disabled={disabled || value === neutral} onClick={() => onChange(neutral)} aria-label={`Reset ${name.toLowerCase()}`}>{neutral}{logarithmic ? (name === 'Stretch' ? '%' : '×') : ''} · original</button><span>{high}</span></div>
  </div>;
}

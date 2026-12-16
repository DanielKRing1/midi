import { synthOscillatorRanges, type SynthOscillator } from '../../domain/synthesizer';
import styles from './synth-panel.module.css';

const waves = ['Sine', 'Triangle', 'Saw', 'Square'];

/** UI adapter helper: illustrates the selected shape, not a measured audio signal. */
function wavePath(shape: number): string {
  const position = shape / 100 * 3, frame = Math.min(2, Math.floor(position)), blend = position - frame;
  const sample = (wave: number, phase: number) => wave === 0 ? Math.sin(phase)
    : wave === 1 ? 2 / Math.PI * Math.asin(Math.sin(phase))
    : wave === 2 ? 2 / Math.PI * Math.atan(Math.tan(phase / 2)) : Math.sign(Math.sin(phase));
  return Array.from({ length: 193 }, (_, i) => {
    const phase = i / 192 * Math.PI * 4;
    const value = sample(frame, phase) * (1 - blend) + sample(frame + 1, phase) * blend;
    return `${i ? 'L' : 'M'}${i * 320 / 192},${36 - value * 26}`;
  }).join(' ');
}

/** UI adapter: edits a SynthOscillator model; accepts a model and change callback.
 * All synthesis stays behind the parent Synthesizer contract.
 */
export function SynthOscillatorControls({ name, oscillator, onChange }: {
  name: 'A' | 'B'; oscillator: SynthOscillator; onChange: (oscillator: SynthOscillator) => void;
}) {
  const selected = waves.findIndex((_, i) => Math.abs(oscillator.shape - i * 100 / 3) < .01);
  function change(key: keyof SynthOscillator, value: number) { onChange({ ...oscillator, [key]: value }); }
  return <fieldset className={styles.oscillator}>
    <legend>Oscillator {name}</legend>
    <svg className={styles.wave} viewBox="0 0 320 72" role="img" aria-label={`Oscillator ${name} waveform illustration`}>
      <path d="M0 36H320" className={styles.baseline} />
      <path d={wavePath(oscillator.shape)} className={styles.curve} />
    </svg>
    <label className={styles.waveChoice}>Waveform<select aria-label={`Oscillator ${name} waveform`} value={selected < 0 ? 'blend' : selected}
      onChange={event => change('shape', Number(event.target.value) * 100 / 3)}>
      {selected < 0 && <option value="blend" disabled>Blended shape</option>}
      {waves.map((wave, i) => <option key={wave} value={i}>{wave}</option>)}
    </select></label>
    {(['shape', 'level'] as const).map(key => <label className={styles.slider} key={key}>
      <span>{key === 'shape' ? 'Wave shape' : 'Level'}<output>{Math.round(oscillator[key])}%</output></span>
      <input type="range" aria-label={`Oscillator ${name} ${key}`} min={0} max={100} step={1} value={oscillator[key]}
        onChange={event => change(key, Number(event.target.value))} />
      {key === 'shape' && <small>Sine → triangle → saw → square</small>}
    </label>)}
    <div className={styles.tuning}>
      {(['semitones', 'cents'] as const).map(key => <label key={key}>{key === 'semitones' ? 'Tune · semitones' : 'Fine · cents'}
        <input type="number" aria-label={`Oscillator ${name} ${key}`} min={synthOscillatorRanges[key][0]} max={synthOscillatorRanges[key][1]}
          step={1} value={oscillator[key]} onChange={event => {
            const value = event.target.valueAsNumber, [min, max] = synthOscillatorRanges[key];
            if (Number.isFinite(value)) change(key, Math.max(min, Math.min(max, Math.round(value))));
          }} />
      </label>)}
    </div>
  </fieldset>;
}

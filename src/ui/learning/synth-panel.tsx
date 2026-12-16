import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { useWorkspaceState } from '../persistence/workspace-state';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Synthesizer } from '../../application/interfaces/synthesizer';
import type { SynthPreview } from '../../application/services/synth-preview';
import { copySynthPatch, synthPatchRanges, type SynthOscillator, type SynthPatch, type SynthPreset } from '../../domain/synthesizer';
import styles from './synth-panel.module.css';
import { SynthOscillatorControls } from './synth-oscillator-controls';

type Setting = keyof typeof synthPatchRanges;
const keys = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k'];
const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B', 'C'];

/** UI adapter: edits shared patches and plays through SynthPreview / Synthesizer.
 * No oscillator, context, storage, transcription or transport implementation knowledge.
 */
export function SynthPanel({ persistence, synth, preview, presets, disabled, onSilence }: {
  persistence: WorkspacePersistence;
  synth: Synthesizer; preview: SynthPreview; presets: readonly SynthPreset[];
  disabled: boolean; onSilence: () => void;
}) {
  const [presetId, setPresetId] = useWorkspaceState(persistence, 'synth.presetId', presets[0]!.id);
  const [patch, setPatch] = useWorkspaceState<SynthPatch>(persistence, 'synth.patch', copySynthPatch(presets[0]!.patch));
  const [modified, setModified] = useWorkspaceState(persistence, 'synth.modified', false);
  const [octave, setOctave] = useWorkspaceState(persistence, 'synth.octave', 4);
  const [expanded, setExpanded] = useWorkspaceState(persistence, 'synth.expanded', false);
  const [pressed, setPressed] = useState<Record<string, number>>({});
  const activeKeys = useRef(new Map<string, number>());
  const [error, setError] = useState<string | null>(null);
  const preset = presets.find(item => item.id === presetId)!;

  const releaseAll = useCallback(() => {
    activeKeys.current.clear(); setPressed({}); preview.stop();
  }, [preview]);
  useEffect(() => { synth.configure(copySynthPatch(patch)); }, [synth, patch]);
  useEffect(() => { if (disabled) releaseAll(); }, [disabled, releaseAll]);
  useEffect(() => {
    const hide = () => { if (document.hidden) releaseAll(); };
    window.addEventListener('blur', releaseAll); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('blur', releaseAll); document.removeEventListener('visibilitychange', hide); preview.stop(); };
  }, [preview, releaseAll]);

  async function press(key: string, pitch: number) {
    if (disabled || activeKeys.current.has(key)) return;
    setError(null); activeKeys.current.set(key, pitch); setPressed(Object.fromEntries(activeKeys.current));
    try { await preview.press(key, pitch); }
    catch (error) {
      activeKeys.current.delete(key); setPressed(Object.fromEntries(activeKeys.current));
      setError(error instanceof Error ? error.message : 'Could not play the sound.');
    }
  }
  function release(key: string) {
    activeKeys.current.delete(key); setPressed(Object.fromEntries(activeKeys.current)); preview.release(key);
  }
  function change(key: Setting, value: number) {
    const next = { ...patch, [key]: value }; synth.configure(next); setPatch(next); setModified(true);
  }
  function changeOscillator(key: 'oscillatorA' | 'oscillatorB', oscillator: SynthOscillator) {
    const next = { ...patch, [key]: oscillator }; synth.configure(next); setPatch(next); setModified(true);
  }
  function choose(id: string) {
    const next = presets.find(item => item.id === id)!;
    synth.configure(copySynthPatch(next.patch)); setPatch(copySynthPatch(next.patch)); setPresetId(id); setModified(false);
  }
  function slider(key: Setting, name: string, description: string) {
    const [min, max] = synthPatchRanges[key];
    const seconds = key.endsWith('Seconds');
    const value = patch[key];
    const formatted = seconds ? (value < 1 ? `${Math.round(value * 1000)} ms` : `${value.toFixed(2)} s`)
      : key === 'mix' ? `A ${100 - value}% · B ${value}%` : key === 'motionRateHz' ? `${value.toFixed(1)} Hz` : `${Math.round(value)}%`;
    return <label className={styles.slider} key={key}>
      <span>{name}<output>{formatted}</output></span>
      <input type="range" aria-label={name} aria-valuetext={formatted} min={min} max={max} step={seconds ? .001 : key === 'motionRateHz' ? .1 : 1}
        value={value} onChange={event => change(key, Number(event.target.value))} />
      <small>{description}</small>
    </label>;
  }
  const attackX = 16 + patch.attackSeconds / 2 * 75;
  const decayX = attackX + 15 + patch.decaySeconds / 2 * 60;
  const sustainY = 74 - patch.sustain / 100 * 60;
  const releaseX = 232 + patch.releaseSeconds / 3 * 72;

  return <section id="synth" className={styles.panel} aria-labelledby="synth-title" tabIndex={0}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) releaseAll(); }}
    onKeyDown={event => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.ctrlKey || event.metaKey || event.altKey) return;
      const index = keys.indexOf(event.key.toLowerCase());
      if (index < 0) return;
      event.preventDefault(); if (!event.repeat) void press(`key-${event.key.toLowerCase()}`, (octave + 1) * 12 + index);
    }} onKeyUp={event => { if (keys.includes(event.key.toLowerCase())) release(`key-${event.key.toLowerCase()}`); }}>
    <header className={styles.heading}>
      <div><p className={styles.eyebrow}>SOUND STUDIO</p><h2 id="synth-title">Make it sound like you.</h2></div>
      <span className={styles.badge}>PRISM SYNTH</span>
    </header>
    <p className={styles.intro}>Create a sound from two waves, or reshape a preset. Play it here, or choose <strong>Displayed notes</strong> in Replay to hear your take with this sound.</p>
    <div className={styles.presetRow}>
      <label>Sound<select aria-label="Synth sound" value={presetId} onChange={event => choose(event.target.value)}>
        {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
      </select></label>
      <button type="button" onClick={() => choose('init')}>Start from scratch</button>
      <button type="button" disabled={!modified} onClick={() => choose(presetId)}>Reset sound</button>
    </div>
    <p className={styles.description}>{preset.description} {modified && <span>· Modified</span>}</p>
    <div className={styles.oscillators}>
      <SynthOscillatorControls name="A" oscillator={patch.oscillatorA} onChange={value => changeOscillator('oscillatorA', value)} />
      <SynthOscillatorControls name="B" oscillator={patch.oscillatorB} onChange={value => changeOscillator('oscillatorB', value)} />
    </div>
    <div className={styles.mix}>{slider('mix', 'A / B blend', 'A only → both waves → B only')}</div>
    <div className={styles.macros}>
      {slider('brightness', 'Brightness', 'Dark and soft → clear and bright')}
      {slider('width', 'Width', 'Focused → detuned stereo voices')}
      {slider('motion', 'Movement', 'Steady tone → repeating filter sweep')}
    </div>
    <details className={styles.details} open={expanded}>
      <summary onClick={event => { event.preventDefault(); setExpanded(value => !value); }}>Shape the sound further <span>Envelope, texture & echo</span></summary>
      <div className={styles.advanced}>
        <fieldset><legend>How each note unfolds</legend>
          <svg className={styles.envelope} viewBox="0 0 320 92" role="img" aria-label="Envelope diagram: attack rises, decay falls to sustain, release fades to silence">
            <path d="M 8 74 H 312" className={styles.baseline} />
            <path d={`M 8 74 L ${attackX} 14 L ${decayX} ${sustainY} L 224 ${sustainY} L ${releaseX} 74`} className={styles.curve} />
            <text x="10" y="89">PRESS</text><text x="218" y="89">RELEASE</text>
          </svg>
          {slider('attackSeconds', 'Attack', 'How slowly a note arrives')}
          {slider('decaySeconds', 'Decay', 'How quickly the first peak settles')}
          {slider('sustain', 'Sustain', 'Level while you keep holding')}
          {slider('releaseSeconds', 'Release', 'Fade after letting go')}
        </fieldset>
        <fieldset><legend>Texture & space</legend>
          {slider('resonance', 'Resonance', 'Emphasize the edge of the filter')}
          {slider('sub', 'Low body', 'Blend a sine wave one octave below')}
          {slider('metal', 'Metal', 'Frequency modulation adds bell-like overtones')}
          {slider('motionRateHz', 'Movement speed', 'Repeats per second')}
          {slider('echo', 'Echo', 'Blend in a short repeating echo')}
        </fieldset>
      </div>
      <p className={styles.hint}>Tone controls change held sounds. Envelope changes apply to new notes. Sounds are synthetic; this is not a sampled piano or a Serum preset player.</p>
    </details>
    <div className={styles.volume}>{slider('volume', 'Synth volume', 'Applies to the keyboard and displayed-note replay')}</div>
    <p className={styles.hint}>Your sound, controls and keyboard octave save automatically on this device and return after reload. Sounds run on your device with no extra downloads.</p>
    <div className={styles.playArea}>
      <div className={styles.keyboardTools}>
        <label>Octave<select aria-label="Keyboard octave" value={octave} onChange={event => { releaseAll(); setOctave(Number(event.target.value)); }}>
          {[2, 3, 4, 5, 6].map(value => <option value={value} key={value}>{value}</option>)}
        </select></label>
        <span className={styles.keyHint}>{disabled ? 'Stop recording or analysis to play.' : 'Hold a note. Hold several for a chord.'}</span>
        <button type="button" onClick={() => { releaseAll(); onSilence(); synth.stop(); }}>Silence</button>
      </div>
      <div data-workspace-scroll="synth-keyboard" className={styles.keyboardScroll}><div className={styles.keyboard} aria-label="Synth keyboard">
        {pitches.map((name, index) => {
          const pitch = (octave + 1) * 12 + index, label = `${name}${octave + (index === 12 ? 1 : 0)}`;
          return <button type="button" key={index} className={name.includes('♯') ? styles.sharp : styles.natural}
            style={name.includes('♯') ? { left: `${[0, 1, 0, 2, 0, 0, 4, 0, 5, 0, 6][index]! / 8 * 100}%` } : undefined}
            aria-label={`Play ${label}`} aria-pressed={Object.values(pressed).includes(pitch)} disabled={disabled}
            onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); void press(`pointer-${event.pointerId}`, pitch); }}
            onPointerUp={event => release(`pointer-${event.pointerId}`)} onPointerCancel={event => release(`pointer-${event.pointerId}`)}
            onLostPointerCapture={event => release(`pointer-${event.pointerId}`)}
            onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); if (!event.repeat) void press(`button-${index}`, pitch); } }}
            onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); release(`button-${index}`); } }}
            onBlur={() => release(`button-${index}`)}
            onClick={event => {
              // Screen readers can activate a button without pointer/key events.
              if (event.detail === 0 && !activeKeys.current.has(`button-${index}`)) {
                void preview.tap(pitch).catch(error => setError(error instanceof Error ? error.message : 'Could not play the sound.'));
              }
            }}><span>{label}</span><kbd>{keys[index]?.toUpperCase()}</kbd></button>;
        })}
      </div></div>
      <p className={styles.hint}>On a computer, focus this panel and play A W S E D F T G Y H U J K. No microphone needed.</p>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}

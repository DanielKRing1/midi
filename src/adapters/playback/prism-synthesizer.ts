import type { Synthesizer } from '../../application/interfaces/synthesizer';
import { copySynthPatch, synthPresets, validateSynthPatch, type SynthPatch, type SynthScope, type SynthVoice } from '../../domain/synthesizer';

type Bus = { input: GainNode; output: GainNode; wet: GainNode; nodes: AudioNode[] };
type Voice = {
  command: SynthVoice; patch: SynthPatch; start: number; gateEnd: number; end: number;
  envelope: GainNode; filter: BiquadFilterNode; carriers: OscillatorNode[];
  pans: StereoPannerNode[]; levels: GainNode[]; sub: GainNode; metal: GainNode; lfo: OscillatorNode;
  movement: GainNode; sources: OscillatorNode[]; nodes: AudioNode[];
};

/** Internal algorithm: harmonics for a generated four-frame wavetable.
 * Blend sine → triangle → saw → square, with no samples or proprietary tables.
 * Web Audio PeriodicWave handles harmonic band limiting for oscillator pitch.
 */
export function prismHarmonics(shape: number): Float32Array<ArrayBuffer> {
  const result = new Float32Array(65);
  const position = shape / 100 * 3, frame = Math.min(2, Math.floor(position)), mix = position - frame;
  const harmonic = (wave: number, n: number) => wave === 0 ? (n === 1 ? 1 : 0)
    : wave === 1 ? (n % 2 ? (n % 4 === 1 ? 1 : -1) / (n * n) : 0)
    : wave === 2 ? (n % 2 ? 1 : -1) / n : (n % 2 ? 1 / n : 0);
  for (let n = 1; n < result.length; n++) result[n] = harmonic(frame, n) * (1 - mix) + harmonic(frame + 1, n) * mix;
  return result;
}

/** Internal algorithm: envelope level before note-off, for click-free early releases. */
export function envelopeLevel(age: number, patch: SynthPatch): number {
  if (age <= 0) return 0;
  if (age < patch.attackSeconds) return age / patch.attackSeconds;
  const decay = (age - patch.attackSeconds) / patch.decaySeconds;
  return decay < 1 ? 1 + (patch.sustain / 100 - 1) * decay : patch.sustain / 100;
}

/** Adapter implementing Synthesizer. Accepts a borrowed Web Audio context factory;
 * never closes that shared clock. Two independent oscillators with two detuned carriers each, sub, FM, low-pass, LFO, ADSR,
 * and scoped echo buses. At most 16 active voice instances; oldest is stolen at capacity.
 */
export class PrismSynthesizer implements Synthesizer {
  private context: BaseAudioContext | null = null;
  private patch: SynthPatch = copySynthPatch(synthPresets[0]!.patch);
  private voices = new Map<string, Voice>();
  private buses = new Map<SynthScope, Bus>();
  private waves: [PeriodicWave | null, PeriodicWave | null] = [null, null];

  constructor(private readonly getContext: () => BaseAudioContext) {}

  async prepare(): Promise<void> {
    this.context ??= this.getContext();
    if ('resume' in this.context && typeof this.context.resume === 'function') await this.context.resume();
  }

  now(): number { return this.context?.currentTime ?? 0; }

  configure(patch: SynthPatch): void {
    validateSynthPatch(patch);
    const changedWave = patch.oscillatorA.shape !== this.patch.oscillatorA.shape || patch.oscillatorB.shape !== this.patch.oscillatorB.shape;
    if (patch.oscillatorA.shape !== this.patch.oscillatorA.shape) this.waves[0] = null;
    if (patch.oscillatorB.shape !== this.patch.oscillatorB.shape) this.waves[1] = null;
    this.patch = copySynthPatch(patch);
    for (const bus of this.buses.values()) this.updateBus(bus);
    for (const voice of this.voices.values()) this.updateVoice(voice, changedWave);
  }

  tailSeconds(): number { return this.patch.releaseSeconds + (this.patch.echo > 0 ? 2 : 0); }

  start(command: SynthVoice): void {
    const context = this.context;
    if (!context) throw new Error('Prepare the synthesizer before playing.');
    if (!command.id || !['playback', 'preview'].includes(command.scope)
      || !Number.isInteger(command.midiPitch) || command.midiPitch < 0 || command.midiPitch > 127
      || !Number.isFinite(command.startSeconds) || command.startSeconds < 0
      || !Number.isFinite(command.velocity) || command.velocity < 0 || command.velocity > 1
      || (command.durationSeconds !== undefined && (!Number.isFinite(command.durationSeconds) || command.durationSeconds <= 0))) {
      throw new Error('Invalid synthesizer voice.');
    }
    this.prune();
    if (this.voices.has(command.id)) throw new Error('A sounding voice already has this ID.');
    if (command.velocity === 0) return;
    if (this.voices.size >= 16) {
      const oldest = [...this.voices.values()].sort((a, b) => a.start - b.start)[0]!;
      this.destroy(oldest);
    }
    const start = Math.max(context.currentTime, command.startSeconds);
    const patch = copySynthPatch(this.patch);
    const envelope = context.createGain(), filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    const carriers = Array.from({ length: 4 }, () => context.createOscillator());
    const pans = carriers.map(() => context.createStereoPanner());
    const levels = carriers.map(() => context.createGain());
    const subOsc = context.createOscillator(), sub = context.createGain();
    const modulator = context.createOscillator(), metal = context.createGain();
    const lfo = context.createOscillator(), movement = context.createGain();
    const frequency = 440 * 2 ** ((command.midiPitch - 69) / 12);
    modulator.connect(metal);
    for (const [i, carrier] of carriers.entries()) {
      carrier.frequency.value = frequency;
      carrier.connect(levels[i]!); levels[i]!.connect(pans[i]!); pans[i]!.connect(filter);
      metal.connect(carrier.frequency);
    }
    subOsc.frequency.value = frequency / 2; subOsc.connect(sub); sub.connect(filter);
    modulator.frequency.value = frequency * 2;
    lfo.connect(movement); movement.connect(filter.detune);
    filter.connect(envelope); envelope.connect(this.bus(command.scope).input);
    const gateEnd = command.durationSeconds === undefined ? Infinity : start + command.durationSeconds;
    const voice: Voice = {
      command: { ...command }, patch, start, gateEnd, end: gateEnd + patch.releaseSeconds,
      envelope, filter, carriers, pans, levels, sub, metal, lfo, movement,
      sources: [...carriers, subOsc, modulator, lfo],
      nodes: [...carriers, ...pans, ...levels, subOsc, modulator, lfo, sub, metal, movement, filter, envelope],
    };
    this.voices.set(command.id, voice);
    this.updateVoice(voice, true, true);
    const gain = envelope.gain, level = command.velocity * .08;
    gain.setValueAtTime(0, start);
    gain.linearRampToValueAtTime(level, start + patch.attackSeconds);
    gain.linearRampToValueAtTime(level * patch.sustain / 100, start + patch.attackSeconds + patch.decaySeconds);
    if (Number.isFinite(gateEnd)) this.scheduleRelease(voice, gateEnd);
    for (const source of voice.sources) { source.start(start); if (Number.isFinite(voice.end)) source.stop(voice.end); }
    carriers[0]!.onended = () => this.destroy(voice);
  }

  release(id: string): void {
    const voice = this.voices.get(id);
    if (!voice) return;
    const now = this.now();
    if (now < voice.start) { this.destroy(voice); return; }
    if (now >= voice.gateEnd) return;
    this.scheduleRelease(voice, now);
    for (const source of voice.sources) source.stop(voice.end);
  }

  stop(scope?: SynthScope): void {
    for (const voice of [...this.voices.values()]) if (!scope || voice.command.scope === scope) this.destroy(voice);
    for (const [key, bus] of this.buses) {
      if (scope && key !== scope) continue;
      for (const node of bus.nodes) node.disconnect();
      this.buses.delete(key);
    }
  }

  dispose(): void { this.stop(); this.waves = [null, null]; this.context = null; }

  private scheduleRelease(voice: Voice, when: number): void {
    const gain = voice.envelope.gain;
    const level = envelopeLevel(when - voice.start, voice.patch) * voice.command.velocity * .08;
    // Replacing a future ramp endpoint must retain its interpolated value, even
    // when a short note ends during attack or decay.
    gain.cancelScheduledValues(when);
    if (when > voice.start) gain.linearRampToValueAtTime(level, when);
    else gain.setValueAtTime(level, when);
    gain.linearRampToValueAtTime(0, when + voice.patch.releaseSeconds);
    voice.gateEnd = when; voice.end = when + voice.patch.releaseSeconds;
  }

  private updateVoice(voice: Voice, changedWave: boolean, initial = false): void {
    const context = this.context!;
    const patch = this.patch, when = Math.max(this.now(), voice.start);
    const set = (parameter: AudioParam, value: number) => initial
      ? parameter.setValueAtTime(value, when) : parameter.setTargetAtTime(value, when, .02);
    if (changedWave) {
      this.waves[0] ??= context.createPeriodicWave(new Float32Array(65), prismHarmonics(patch.oscillatorA.shape));
      this.waves[1] ??= context.createPeriodicWave(new Float32Array(65), prismHarmonics(patch.oscillatorB.shape));
      voice.carriers.forEach((carrier, index) => carrier.setPeriodicWave(this.waves[index < 2 ? 0 : 1]!));
    }
    const frequency = 440 * 2 ** ((voice.command.midiPitch - 69) / 12);
    voice.carriers.forEach((carrier, index) => {
      const oscillator = index < 2 ? patch.oscillatorA : patch.oscillatorB;
      const weight = index < 2 ? 1 - patch.mix / 100 : patch.mix / 100;
      const sign = index % 2 ? 1 : -1;
      set(carrier.frequency, frequency * 2 ** (oscillator.semitones / 12));
      set(carrier.detune, oscillator.cents + sign * patch.width / 100 * 18);
      set(voice.levels[index]!.gain, weight * oscillator.level / 100);
      set(voice.pans[index]!.pan, sign * patch.width / 100 * .85);
    });
    set(voice.filter.frequency, Math.min(context.sampleRate * .45, 100 * 160 ** (patch.brightness / 100)));
    set(voice.filter.Q, .5 + patch.resonance / 100 * 5);
    set(voice.sub.gain, patch.sub / 100);
    set(voice.metal.gain, frequency * patch.metal / 100 * 2);
    set(voice.lfo.frequency, patch.motionRateHz);
    set(voice.movement.gain, patch.motion / 100 * 1800);
  }

  private bus(scope: SynthScope): Bus {
    const existing = this.buses.get(scope);
    if (existing) return existing;
    const context = this.context!;
    const input = context.createGain(), output = context.createGain(), wet = context.createGain();
    const delay = context.createDelay(1), feedback = context.createGain(), compressor = context.createDynamicsCompressor();
    delay.delayTime.value = .24; feedback.gain.value = .24;
    compressor.threshold.value = -12; compressor.knee.value = 12; compressor.ratio.value = 8;
    compressor.attack.value = .003; compressor.release.value = .12;
    input.connect(compressor); input.connect(delay); delay.connect(feedback); feedback.connect(delay);
    delay.connect(wet); wet.connect(compressor); compressor.connect(output); output.connect(context.destination);
    const bus = { input, output, wet, nodes: [input, output, wet, delay, feedback, compressor] };
    output.gain.value = this.patch.volume / 100 * .65;
    wet.gain.value = this.patch.echo / 100 * .5;
    this.buses.set(scope, bus); this.updateBus(bus); return bus;
  }

  private updateBus(bus: Bus): void {
    bus.output.gain.setTargetAtTime(this.patch.volume / 100 * .65, this.now(), .02);
    bus.wet.gain.setTargetAtTime(this.patch.echo / 100 * .5, this.now(), .02);
  }

  private prune(): void {
    for (const voice of [...this.voices.values()]) if (voice.end <= this.now()) this.destroy(voice);
  }

  private destroy(voice: Voice): void {
    if (this.voices.get(voice.command.id) !== voice) return;
    this.voices.delete(voice.command.id);
    voice.carriers[0]!.onended = null;
    for (const source of voice.sources) { try { source.stop(); } catch { /* Already ended. */ } }
    for (const node of voice.nodes) node.disconnect();
  }
}

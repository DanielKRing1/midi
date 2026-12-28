import { SoundTouchSampleProcessor } from '../adapters/playback/soundtouch-sample-processor';
import { IndexedDbWorkspaceStore } from '../adapters/storage/indexeddb-workspace-store';
import { WorkspacePersistence } from '../application/services/workspace-persistence';
import { HelperMemoryMonitor } from '../adapters/audio/helper-memory-monitor';
import { RandomAudioSlicer } from '../application/implementations/random-audio-slicer';
import { browserAudioMemory } from '../adapters/audio/browser-audio-memory';
import { SourceAudioLoader } from '../application/services/source-audio-loader';
import { FileAudioLoader } from '../application/services/file-audio-loader';
import { RecordingAudioLoader } from '../application/services/recording-audio-loader';
import { KeycloakCloudAuth } from '../adapters/auth/keycloak-cloud-auth';
import { UrlAudioLoader } from '../adapters/audio/url-audio-loader';
import { FixedAudioSlicer } from '../application/implementations/fixed-audio-slicer';
import { BrowserSampleDecoder } from '../adapters/audio/browser-sample-decoder';
import { BrowserSampleSequencer } from '../adapters/playback/browser-sample-sequencer';
import { ChopController } from '../application/services/chop-controller';
import { TemporalNoteSmoother } from '../application/implementations/temporal-note-smoother';
import { SingingNoteSmoother } from '../application/implementations/singing-note-smoother';
import { AnalysisController } from '../application/services/analysis-controller';
import { FileSource } from '../adapters/audio/file-source';
import { MicrophoneSource } from '../adapters/audio/microphone-source';
import { IndexedDbAudioLibrary } from '../adapters/storage/indexeddb-audio-library';
import { CrepeTranscriber } from '../adapters/transcription/crepe/crepe-transcriber';
import { BasicPitchTranscriber } from '../adapters/transcription/basic-pitch/basic-pitch-transcriber';
import { KonvaTimelineView } from '../adapters/visualization/konva-timeline-view';
import type { LearningAppProps } from '../ui/learning/learning-app';
import type { Transcriber } from '../application/interfaces/transcriber';
import { PrismSynthesizer } from '../adapters/playback/prism-synthesizer';
import { SynthPreview } from '../application/services/synth-preview';
import { synthPresets, validateSynthPatch, type SynthPatch } from '../domain/synthesizer';
import { AudioMidiPlayer } from '../adapters/playback/audio-midi-player';

/** Composition service: the sole place that selects concrete implementations. */
export async function composeLearningApp(): Promise<LearningAppProps> {
  const persistence = new WorkspacePersistence(new IndexedDbWorkspaceStore());
  const restored = await persistence.restore();
  const patch = persistence.read<SynthPatch | null>('synth.patch', null);
  if (patch) validateSynthPatch(patch);
  const library = new IndexedDbAudioLibrary();
  let audioContext: AudioContext | null = null;
  const getAudioContext = () => {
    if (!audioContext || audioContext.state === 'closed') audioContext = new AudioContext();
    return audioContext;
  };
  const decoder = new BrowserSampleDecoder(getAudioContext);
  const cloudAuth = new KeycloakCloudAuth();
  cloudAuth.restoreCallback();
  const audioLoader = new SourceAudioLoader({ file: new FileAudioLoader(decoder), recording: new RecordingAudioLoader(library), url: new UrlAudioLoader(decoder, cloudAuth, undefined, ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) });
  const synthesizer = new PrismSynthesizer(getAudioContext);
  const choice = (label: string, create: (profileId?: string) => Transcriber) => {
    const { info, capabilities } = create();
    return { id: info.id, label, capabilities, create };
  };
  const chopController = new ChopController(new FixedAudioSlicer(), new RandomAudioSlicer(Math.random, () => crypto.randomUUID()), audioLoader, new BrowserSampleSequencer(getAudioContext, new SoundTouchSampleProcessor()), () => crypto.randomUUID(), browserAudioMemory(), new HelperMemoryMonitor(), ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname));
  const controller = new AnalysisController({ source: new MicrophoneSource(), library, createId: () => crypto.randomUUID() });
  if (restored.snapshot.chop) chopController.restore(restored.snapshot.chop, restored.audio);
  if (restored.snapshot.analysis) controller.restore(restored.snapshot.analysis);
  return {
    persistence,
    cloudAuth,
    noteSmoothers: [
      { id: 'temporal', label: 'Current cleanup', description: 'Duration-based cleanup. Stronger settings may join intentional quick repeats.', implementation: new TemporalNoteSmoother() },
      { id: 'singing', label: 'Singing · trial', description: 'Uses nearby stable notes to reduce brief pitch excursions. Preserves detected attacks and same-pitch repetitions; may retain more fragments. Still being evaluated.', implementation: new SingingNoteSmoother() },
    ],
    chopController,
    synthesizer,
    synthPreview: new SynthPreview(synthesizer),
    synthPresets,
    player: new AudioMidiPlayer(library, synthesizer, getAudioContext),
    controller,
    engines: [
      { ...choice('CREPE · single notes', (profileId = 'voice-raw-v3') => new CrepeTranscriber(undefined, profileId)), recommendedSmoothing: { label: 'Voice', strength: 64 }, profiles: [
        { id: 'voice-raw-v3', label: 'Voice', description: 'The latest singing settings, with a small average Raw improvement. Smoothing remains at 64%.', defaultSmoothing: { preset: 'recommended', strength: 64 } },
        { id: 'singing-v1', label: 'Singing attacks · trial', description: 'Looks for new syllables even when pitch stays the same. Try the current 64% cleanup first, then compare cleanup methods below. May add false attacks; fresh singing tests are still needed.', defaultSmoothing: { preset: 'recommended', strength: 64 } },
        { id: 'voice-raw-v2', label: 'Previous Voice', description: 'The previous best Raw settings, with the same 64% smoothing, for comparison.', defaultSmoothing: { preset: 'recommended', strength: 64 } },
        { id: 'voice-gated', label: 'Earlier Voice', description: 'The previous voice settings, with the same 64% smoothing, for comparison.', defaultSmoothing: { preset: 'recommended', strength: 64 } },
        { id: 'original', label: 'Original', description: 'The original decoder settings, without smoothing.', defaultSmoothing: { preset: 'raw', strength: 0 } },
      ] },
      { ...choice('Basic Pitch · simultaneous notes', (profileId = 'voice-raw-v3') => new BasicPitchTranscriber(profileId)), recommendedSmoothing: { label: 'Voice', strength: 30 }, profiles: [
        { id: 'voice-raw-v3', label: 'Voice', description: 'The latest singing settings. Fewer extras on average; may miss some notes, especially very high pitches. Smoothing remains at 30%.', defaultSmoothing: { preset: 'recommended', strength: 30 } },
        { id: 'voice-raw-v2', label: 'Previous Voice', description: 'The previous best Raw settings, with the same 30% smoothing, for comparison.', defaultSmoothing: { preset: 'recommended', strength: 30 } },
        { id: 'voice-vocadito', label: 'Earlier Voice', description: 'The previous voice settings, with the same 30% smoothing, for comparison.', defaultSmoothing: { preset: 'recommended', strength: 30 } },
        { id: 'voice-recovery', label: 'First Voice', description: 'The earlier voice settings, without smoothing, for comparison.', defaultSmoothing: { preset: 'raw', strength: 0 } },
        { id: 'live-preview', label: 'Live preview', description: 'Buffered provisional results with short fragments. Update speed depends on your device.', defaultSmoothing: { preset: 'raw', strength: 0 } },
        { id: 'original', label: 'Original', description: 'The original decoder settings, without smoothing.', defaultSmoothing: { preset: 'raw', strength: 0 } },
      ] },
    ],
    createFileSource: (file: File) => new FileSource(file),
    createTimelineView: () => new KonvaTimelineView(),
  };
}

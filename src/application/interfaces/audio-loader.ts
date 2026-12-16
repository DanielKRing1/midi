import type { AudioLoadRequest } from '../../domain/audio-loading';
import type { SampleAudio } from '../../domain/samples';
/** Shared loading boundary: any origin becomes the same owned PCM model.
 * Superseded loads must honor abort where possible; callers also reject late results.
 */
export interface AudioLoader { load(request: AudioLoadRequest, signal: AbortSignal): Promise<SampleAudio> }

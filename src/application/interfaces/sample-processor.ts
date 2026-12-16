import type { AudioSlice, SampleAudio } from '../../domain/samples';
/** Interface: render a slice's nondestructive modifications as owned PCM at the source sample rate.
 * Original audio is immutable. Output has playbackFrames(slice) frames in each source channel.
 */
export interface SampleProcessor { process(audio: SampleAudio, slice: AudioSlice): Float32Array[] }

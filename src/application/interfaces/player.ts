import type { PlaybackRequest, PlaybackState } from '../../domain/playback';

/** Playback capability: owns sound and its clock; rendering only observes position. */
export interface Player {
  play(request: PlaybackRequest): Promise<void>;
  pause(): void;
  stop(): void;
  seek(seconds: number): Promise<void>;
  snapshot(): PlaybackState;
  subscribe(listener: (state: PlaybackState) => void): () => void;
  dispose(): Promise<void>;
}

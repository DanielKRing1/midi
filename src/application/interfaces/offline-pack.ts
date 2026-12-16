/** Static offline application files, separate from saved recordings and workspace data. */
export interface OfflineReadiness {
  readonly shell: boolean;
  readonly models: boolean;
}

export interface OfflinePack {
  readonly available: boolean;
  prepare(): Promise<void>;
  status(): Promise<OfflineReadiness | null>;
  onChange(listener: () => void): () => void;
  repairShell(): Promise<OfflineReadiness | null>;
  saveModels(): Promise<OfflineReadiness | null>;
}

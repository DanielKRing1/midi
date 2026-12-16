import type { OfflinePack, OfflineReadiness } from '../interfaces/offline-pack';

/** Explicitly request every optional model, without mixing shell and model readiness. */
export async function saveCompletePack(pack: OfflinePack): Promise<OfflineReadiness> {
  const status = await pack.status();
  if (!status?.shell && !(await pack.repairShell())?.shell)
    throw new Error('Offline shell could not be saved');
  const result = await pack.saveModels();
  if (!result?.shell || !result.models) throw new Error('Offline models could not be saved');
  return result;
}

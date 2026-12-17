import { useEffect, useState } from 'react';
import type { OfflinePack, OfflineReadiness } from '../../application/interfaces/offline-pack';
import { saveCompletePack } from '../../application/services/offline-preparation';

/** Models remain lazy unless the user explicitly saves both. */
export function OfflineControls({ pack }: { pack: OfflinePack }) {
  const [ready, setReady] = useState<OfflineReadiness | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!pack.available) return;
    let alive = true;
    const refresh = () => {
      void pack.status().then((state) => { if (alive) setReady(state); }).catch(() => {});
    };
    const unsubscribe = pack.onChange(refresh);
    void pack.prepare().then(refresh).catch(refresh);
    return () => { alive = false; unsubscribe(); };
  }, [pack]);

  async function saveModels() {
    setPending(true);
    setError(false);
    try { setReady(await saveCompletePack(pack)); }
    catch { setError(true); }
    finally { setPending(false); }
  }

  if (!pack.available) return null;
  return <aside aria-label="Offline use" style={{ padding: '0.75rem 1rem' }}>
    <p role="status">{ready?.shell ? 'App saved for offline use.' : 'Saving the app for offline use when a connection is available.'}{' '}
      {ready?.models ? 'Both note-detection models are saved. ' : 'Each note-detection model saves when you use it. '}
      Importing audio from a web URL still needs a connection and a compatible server.
    </p>
    {!ready?.models && <button type="button" onClick={() => void saveModels()} disabled={pending || !ready}>
      {pending ? 'Saving both note-detection models…' : 'Save both models for offline use'}
    </button>}
    {error && <p role="status">Both models were not fully saved. Reconnect or free browser storage and retry. Your workspace was not changed.</p>}
  </aside>;
}

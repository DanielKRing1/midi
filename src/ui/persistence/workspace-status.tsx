import { useEffect, useSyncExternalStore } from 'react';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';

/** UI adapter: honest save feedback and an exit guard for pending/failed commits. */
export function WorkspaceStatus({ persistence }: { persistence: WorkspacePersistence }) {
  const state = useSyncExternalStore(persistence.subscribe, persistence.snapshot);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (persistence.snapshot().status !== 'saved') { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [persistence]);
  return <aside aria-label="Workspace saving" style={{ fontSize: 12, padding: '8px 0' }}>
    {state.status === 'error' ? <><span role="alert">Not saved: {state.error} Keep this page open.</span> <button onClick={() => void persistence.flush()}>Retry saving</button></>
      : <span role="status">{state.status === 'saving' ? 'Saving on this device…' : 'Saved on this device'}</span>}
  </aside>;
}

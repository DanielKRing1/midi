import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';

/** UI adapter hook: persist user changes at the setter, not in a later render/unload effect. */
export function useWorkspaceState<T>(workspace: WorkspacePersistence, key: string, fallback: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => workspace.read(key, fallback));
  const current = useRef(value);
  const set = useCallback((next: SetStateAction<T>) => {
    const value = typeof next === 'function' ? (next as (value: T) => T)(current.current) : next;
    current.current = value; workspace.set(key, value); setValue(value);
  }, [workspace, key]);
  return [value, set];
}

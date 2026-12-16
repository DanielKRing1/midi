import { useEffect, useState } from 'react';

type State = 'available' | 'downloading' | 'saved' | 'error' | 'unavailable';
const base = import.meta.env.BASE_URL;
const workerUrl = `${base}offline-worker.js`;

function filesAreSaved(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const cleanup = (value: boolean) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(value);
    };
    const timeout = window.setTimeout(() => cleanup(false), 2500);
    channel.port1.onmessage = ({ data }) => cleanup(data === true);
    try { worker.postMessage('midi-offline-status', [channel.port2]); }
    catch { cleanup(false); }
  });
}

async function waitForInstall(registration: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
  if (registration.active) return registration.active;
  return new Promise((resolve) => {
    let worker: ServiceWorker | null = null;
    const finish = (result: ServiceWorker | null) => {
      window.clearTimeout(timer);
      registration.removeEventListener('updatefound', bind);
      worker?.removeEventListener('statechange', check);
      resolve(result);
    };
    const check = () => {
      if (registration.active?.state === 'activated') finish(registration.active);
      else if (worker?.state === 'redundant') finish(null);
    };
    const bind = () => {
      worker?.removeEventListener('statechange', check);
      worker = registration.installing ?? registration.waiting ?? registration.active;
      worker?.addEventListener('statechange', check);
      check();
    };
    const timer = window.setTimeout(() => finish(null), 90_000);
    registration.addEventListener('updatefound', bind);
    bind();
  });
}

/** Explicitly save only this release's static files; audio and workspace storage stay independent. */
export function OfflineControls() {
  const supported = import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator;
  const [state, setState] = useState<State>(supported ? 'available' : 'unavailable');
  useEffect(() => {
    if (!supported) return;
    let alive = true;
    void navigator.serviceWorker.getRegistration(base).then(async (registration) => {
      if (registration?.active && await filesAreSaved(registration.active) && alive)
        setState((previous) => previous === 'available' ? 'saved' : previous);
    }).catch(() => {});
    return () => { alive = false; };
  }, [supported]);

  async function save() {
    setState('downloading');
    try {
      const registration = await navigator.serviceWorker.register(workerUrl, { scope: base, updateViaCache: 'none' });
      const active = await waitForInstall(registration);
      if (!active || !await filesAreSaved(active)) {
        // An identical active worker will not reinstall itself after storage eviction.
        // Refill its immutable cache, without clearing the registration or workspace.
        if (!active) throw new Error('Offline worker did not install.');
        const repaired = await new Promise<boolean>((resolve) => {
          const message = new MessageChannel();
          const timer = window.setTimeout(() => { message.port1.close(); resolve(false); }, 90_000);
          message.port1.onmessage = ({ data }) => {
            window.clearTimeout(timer); message.port1.close(); resolve(data === true);
          };
          try { active.postMessage('midi-offline-repair', [message.port2]); }
          catch { window.clearTimeout(timer); message.port1.close(); resolve(false); }
        });
        if (!repaired) throw new Error('Offline files were not saved.');
      }
      setState('saved');
    } catch {
      setState('error');
    }
  }
  if (state === 'unavailable') return null;
  return <aside aria-label="Offline use" style={{ padding: '0.75rem 1rem' }}>
    {state !== 'saved' && <button type="button" onClick={() => void save()} disabled={state === 'downloading'}>
      {state === 'error' ? 'Retry offline download' : state === 'downloading' ? 'Saving offline files…' : 'Save MIDI for offline use'}
    </button>}
    <p role="status">
      {state === 'saved' ? 'Available offline. Importing audio from a web URL still needs a connection and a compatible server.'
        : state === 'error' ? 'Offline files were not saved. Reconnect or free browser storage, then retry. Your workspace was not changed.'
        : state === 'downloading' ? 'Downloading the app and both note detection models. You can keep this tab open while it saves.'
        : 'Download the app and its note detection models (about 8 MB).'}
    </p>
  </aside>;
}

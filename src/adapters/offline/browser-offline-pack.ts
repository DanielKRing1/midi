import type { OfflinePack, OfflineReadiness } from '../../application/interfaces/offline-pack';

export class BrowserOfflinePack implements OfflinePack {
  readonly available: boolean;

  constructor(private readonly base: string, production: boolean) {
    this.available = production && window.isSecureContext && 'serviceWorker' in navigator;
  }

  async prepare() {
    await navigator.serviceWorker.register(`${this.base}offline-worker.js`, {
      scope: this.base,
      updateViaCache: 'none',
    });
  }

  onChange(listener: () => void): () => void {
    const online = () => { void this.prepare().then(listener).catch(() => {}); };
    navigator.serviceWorker.addEventListener('controllerchange', listener);
    window.addEventListener('online', online);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', listener);
      window.removeEventListener('online', online);
    };
  }

  status() { return this.request('midi-offline-status', 3000); }
  repairShell() { return this.request('midi-offline-repair', 90_000); }
  saveModels() { return this.request('midi-offline-models', 90_000); }

  private request(operation: string, wait: number): Promise<OfflineReadiness | null> {
    const worker = navigator.serviceWorker.controller;
    if (!worker) return Promise.resolve(null);
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const cleanup = (value: OfflineReadiness | null) => {
        window.clearTimeout(timeout);
        channel.port1.close();
        resolve(value);
      };
      const timeout = window.setTimeout(() => cleanup(null), wait);
      channel.port1.onmessage = ({ data }) => cleanup(
        typeof data?.shell === 'boolean' && typeof data?.models === 'boolean' ? data : null,
      );
      try { worker.postMessage(operation, [channel.port2]); }
      catch { cleanup(null); }
    });
  }
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LearningApp } from '../ui/learning/learning-app';
import { composeLearningApp } from './composition';
import { OfflineControls } from '../ui/learning/offline-controls';
import { BrowserOfflinePack } from '../adapters/offline/browser-offline-pack';

const container = document.getElementById('root');
if (!container) throw new Error('App root is missing.');
const root = createRoot(container);
const offlinePack = new BrowserOfflinePack(import.meta.env.BASE_URL, import.meta.env.PROD);
let disposed = false;
let app: Awaited<ReturnType<typeof composeLearningApp>> | null = null;
async function boot() {
  root.render(<p role="status">Restoring your workspace…</p>);
  try {
    const restored = await composeLearningApp();
    if (disposed) return;
    app = restored;
    root.render(<StrictMode><LearningApp {...restored} /><OfflineControls pack={offlinePack} /></StrictMode>);
  } catch (error) {
    if (!disposed) root.render(<main><h1>Could not restore your workspace</h1><p role="alert">{error instanceof Error ? error.message : 'Local storage is unavailable.'}</p><p>Your saved data has not been cleared or replaced.</p><button onClick={() => void boot()}>Retry restoration</button></main>);
  }
}
void boot();
if (import.meta.hot) import.meta.hot.dispose(async () => {
  disposed = true;
  // Commit edits before teardown stops transports and cancels active tasks.
  await app?.persistence.flush(); root.unmount(); await app?.controller.cancel().catch(() => {});
  app?.chopController.dispose(); app?.synthesizer.dispose(); await app?.player.dispose().catch(() => {});
});

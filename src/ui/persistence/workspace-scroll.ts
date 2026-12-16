import { useEffect } from 'react';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';

/** UI adapter: restores each tab's document and nested panel scroll positions. */
export function useWorkspaceScroll(persistence: WorkspacePersistence, tab: string) {
  useEffect(() => {
    const key = `scroll.${tab}`;
    const saved = persistence.read(key, { page: 0, panels: {} as Record<string, { top: number; left: number }> });
    const panels = () => Array.from(document.querySelectorAll<HTMLElement>('[data-workspace-scroll]'));
    let restoring = true;
    const restore = requestAnimationFrame(() => {
      window.scrollTo(0, saved.page);
      for (const panel of panels()) { const position = saved.panels[panel.dataset.workspaceScroll!]; panel.scrollTop = position?.top ?? 0; panel.scrollLeft = position?.left ?? 0; }
      restoring = false;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: typeof saved | null = null;
    const flush = () => { clearTimeout(timer); timer = undefined; if (pending) { persistence.set(key, pending); pending = null; } };
    const scroll = () => {
      if (restoring) return;
      pending = { page: window.scrollY, panels: Object.fromEntries(panels().map(panel => [panel.dataset.workspaceScroll!, { top: panel.scrollTop, left: panel.scrollLeft }])) };
      // Save the first change promptly; bound repeated writes while scrolling.
      if (!timer) { flush(); timer = setTimeout(flush, 100); }
    };
    document.addEventListener('scroll', scroll, true); window.addEventListener('pagehide', flush);
    return () => { cancelAnimationFrame(restore); flush(); document.removeEventListener('scroll', scroll, true); window.removeEventListener('pagehide', flush); };
  }, [persistence, tab]);
}

import { useEffect, useState } from 'react';
import styles from './pinned-sample-preview.module.css';

/** Keep the selected chop's preview available even when its editor is scrolled
 * inside the pad grid. Follow the visual viewport when a phone keyboard opens.
 */
export function PinnedSamplePreview({ name, disabled, playing, onPlay, onStop }: {
  name: string; disabled: boolean; playing: boolean; onPlay: () => void; onStop: () => void;
}) {
  const [keyboardInset, setKeyboardInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => setKeyboardInset(viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0);
    update();
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      window.removeEventListener('resize', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  }, []);
  return <aside aria-label="Pinned chop preview" className={styles.bar} style={{ bottom: `calc(${keyboardInset}px + max(10px, env(safe-area-inset-bottom)))` }}>
    <div className={styles.name}><small>{playing ? 'PREVIEW PLAYING' : 'EDITING'}</small><strong title={name}>{name}</strong></div>
    <button type="button" className={styles.play} aria-label="Play current chop" disabled={disabled} onClick={onPlay}>▶ Play chop</button>
    <button type="button" aria-label="Stop chop playback" disabled={disabled} onClick={onStop}>■ Stop</button>
  </aside>;
}

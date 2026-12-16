import { useEffect, useState } from 'react';

/** UI adapter helper: reads the responsive CSS grid so an editor follows a complete row. */
export function useGridColumns() {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [columns, setColumns] = useState(2);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const tracks = getComputedStyle(element).gridTemplateColumns.trim();
      setColumns(tracks && tracks !== 'none' ? tracks.split(/\s+/).length : 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { ref, columns };
}

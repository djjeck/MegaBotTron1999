/**
 * The map's zoom as a CSS custom property, `--zoom`, on React Flow's element (docs/design/graph-
 * editor.md §7): the compact tiers size their footer, chip and badge on screen, whatever the zoom
 * (`calc(24px / var(--zoom))`), so they read the zoom without a card being drawn again as it moves.
 * Drawn inside `ReactFlow`, once its element is known; it draws nothing itself.
 */
import { useStore } from '@xyflow/react';
import { useLayoutEffect } from 'react';

export function ZoomScale() {
  const zoom = useStore((s) => s.transform[2]);
  const map = useStore((s) => s.domNode);
  useLayoutEffect(() => {
    map?.style.setProperty('--zoom', String(zoom));
  }, [zoom, map]);
  return null;
}

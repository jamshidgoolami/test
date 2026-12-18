'use client';

import { useRef, useState } from 'react';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useUiStore } from '@/features/notes/stores/ui-store';

interface ResizeHandleProps {
  side: 'tree' | 'info';
  visible: boolean;
}

export function ResizeHandle({ side, visible }: ResizeHandleProps) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);

  if (!visible) return null;

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const ui = useUiStore.getState();
    startXRef.current = event.clientX;
    startWidthRef.current = side === 'tree' ? ui.treeWidth : ui.infoWidth;
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional.
    }
  };

  const onMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const rtl = document.documentElement.dir === 'rtl';
    const dx = event.clientX - startXRef.current;
    let delta: number;
    if (side === 'tree') delta = rtl ? -dx : dx;
    else delta = rtl ? dx : -dx;
    const ui = useUiStore.getState();
    if (side === 'tree') ui.setTreeWidth(startWidthRef.current + delta);
    else ui.setInfoWidth(startWidthRef.current + delta);
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const rtl = document.documentElement.dir === 'rtl';
    const ui = useUiStore.getState();
    const step = 20;
    // ArrowRight increases tree width in LTR; in RTL it decreases; the info panel is mirrored.
    let direction = event.key === 'ArrowRight' ? 1 : -1;
    if (rtl) direction = -direction;
    if (side === 'info') direction = -direction;
    if (side === 'tree') ui.setTreeWidth(ui.treeWidth + direction * step);
    else ui.setInfoWidth(ui.infoWidth + direction * step);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'tree' ? t('resizeTreePanel') : t('resizeInfoPanel')}
      tabIndex={0}
      data-dragging={dragging}
      onPointerDown={startDrag}
      onPointerMove={onMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      className="resize-handle no-print focus-visible:bg-primary-soft focus-visible:outline-none"
      title={side === 'tree' ? t('resizeTreePanel') : t('resizeInfoPanel')}
    />
  );
}

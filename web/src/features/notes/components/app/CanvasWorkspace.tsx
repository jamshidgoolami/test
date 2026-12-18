'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Check,
  Download,
  ExternalLink,
  FileText,
  Group,
  Image as ImageIcon,
  Link2,
  Loader2,
  Maximize2,
  Plus,
  Search,
  StickyNote,
  MoveHorizontal,
  MoveVertical,
  Trash2,
  Type,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { ApiError, apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import { useNoteCacheStore } from '@/features/notes/stores/note-cache-store';
import type {
  CanvasAssetDTO,
  CanvasCardDTO,
  CanvasDTO,
  CanvasDataDTO,
  CanvasEdgeDTO,
  CanvasGroupDTO,
} from '@/features/notes/lib/types';

interface CanvasWorkspaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const EMPTY_DATA: CanvasDataDTO = { cards: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
const CARD_COLORS = ['#0f766e', '#b45309', '#7c3aed', '#be123c', '#2563eb'];

const newId = (prefix: string) =>
  `${prefix}-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));
}

function edgePath(from: CanvasCardDTO, to: CanvasCardDTO): { d: string; mx: number; my: number } {
  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height / 2;
  const x2 = to.x + to.width / 2;
  const y2 = to.y + to.height / 2;
  // Connect the facing edges of the two cards.
  const dx = x2 - x1;
  const dy = y2 - y1;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const sx = horizontal ? from.x + (dx >= 0 ? from.width : 0) : x1;
  const sy = horizontal ? y1 : from.y + (dy >= 0 ? from.height : 0);
  const ex = horizontal ? to.x + (dx >= 0 ? 0 : to.width) : x2;
  const ey = horizontal ? y2 : to.y + (dy >= 0 ? 0 : to.height);
  const bend = Math.max(40, Math.min(140, Math.hypot(ex - sx, ey - sy) * 0.3));
  const c1x = horizontal ? sx + (dx >= 0 ? bend : -bend) : sx;
  const c1y = horizontal ? sy : sy + (dy >= 0 ? bend : -bend);
  const c2x = horizontal ? ex + (dx >= 0 ? -bend : bend) : ex;
  const c2y = horizontal ? ey : ey + (dy >= 0 ? -bend : bend);
  const mx = (sx + c1x + c2x + ex) / 4;
  const my = (sy + c1y + c2y + ey) / 4;
  return { d: `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`, mx, my };
}

export function CanvasWorkspace({ open, onOpenChange }: CanvasWorkspaceProps) {
  const { t, locale } = useI18n();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const notes = snapshot?.notes ?? [];

  const [canvases, setCanvases] = useState<CanvasDTO[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<CanvasDTO | null>(null);
  const [data, setData] = useState<CanvasDataDTO>(EMPTY_DATA);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [multiSelected, setMultiSelected] = useState<string[]>([]);
  const [cardQuery, setCardQuery] = useState('');
  const noteDetails = useNoteCacheStore((state) => state.details);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  const [notePickerOpen, setNotePickerOpen] = useState(false);
  const [noteQuery, setNoteQuery] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const dataRef = useRef<CanvasDataDTO>(EMPTY_DATA);
  /** ID of the Canvas that dataRef/title belong to. Set synchronously on switch. */
  const canvasIdRef = useRef<string | null>(null);
  const canvasVersionRef = useRef(1);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const titleTimerRef = useRef<number | null>(null);
  const pendingDataRef = useRef<{ id: string; data: CanvasDataDTO } | null>(null);
  const pendingTitleRef = useRef<{ id: string; title: string } | null>(null);
  const loadSeqRef = useRef(0);
  const patchQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<{ mode: 'pan'; startX: number; startY: number; originX: number; originY: number } | null>(null);

  const notesById = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);

  // Load note bodies for live previews on note cards that are not cached yet.
  useEffect(() => {
    if (!open) return;
    const missing = data.cards
      .filter((card) => card.type === 'note' && card.noteId && !useNoteCacheStore.getState().details[card.noteId])
      .map((card) => card.noteId as string);
    for (const noteId of Array.from(new Set(missing)).slice(0, 30)) {
      void apiFetch<{ note: import('@/features/notes/lib/types').NoteDetailDTO }>(`/api/negar/notes/${noteId}`)
        .then((result) => useNoteCacheStore.getState().setDetail(result.note))
        .catch(() => undefined);
    }
  }, [data.cards, open]);

  const selectedIds = useMemo(
    () => Array.from(new Set([...(selectedCardId ? [selectedCardId] : []), ...multiSelected])).filter((id) => data.cards.some((card) => card.id === id)),
    [data.cards, multiSelected, selectedCardId],
  );

  /** Sends PATCH requests in order and reads the latest version at send time. */
  const patchCanvas = useCallback((id: string, body: Record<string, unknown>): Promise<CanvasDTO> => {
    const run = async (): Promise<CanvasDTO> => {
      const payload = { ...body, baseVersion: canvasVersionRef.current };
      let result: { canvas: CanvasDTO };
      try {
        result = await apiFetch<{ canvas: CanvasDTO }>(`/api/negar/canvases/${id}`, { method: 'PATCH', body: payload });
      } catch (error) {
        if (error instanceof ApiError && (error.code === 'NETWORK_ERROR' || error.status >= 500)) {
          await new Promise((resolve) => window.setTimeout(resolve, 400));
          result = await apiFetch<{ canvas: CanvasDTO }>(`/api/negar/canvases/${id}`, { method: 'PATCH', body: payload });
        } else {
          throw error;
        }
      }
      canvasVersionRef.current = result.canvas.version;
      return result.canvas;
    };
    const next = patchQueueRef.current.then(run, run);
    patchQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const persistData = useCallback(async () => {
    const pending = pendingDataRef.current;
    pendingDataRef.current = null;
    if (!pending) return;
    const { id, data: payload } = pending;
    if (canvasIdRef.current === id) setSaveState('saving');
    try {
      const saved = await patchCanvas(id, { data: payload });
      setCanvases((list) =>
        list.map((item) => (item.id === saved.id ? { ...item, updatedAt: saved.updatedAt } : item)),
      );
      setCanvas((current) =>
        current && current.id === saved.id
          ? { ...current, updatedAt: saved.updatedAt, version: saved.version }
          : current,
      );
      if (canvasIdRef.current === id && !pendingDataRef.current && !saveTimerRef.current) {
        setSaveState('saved');
      }
    } catch (error) {
      if (!pendingDataRef.current && canvasIdRef.current === id) pendingDataRef.current = pending;
      if (canvasIdRef.current === id) setSaveState('error');
      toast.error(errorMessage(error, locale));
    }
  }, [locale, patchCanvas]);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    setSaveState('saving');
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persistData();
    }, 600);
  }, [persistData]);

  const updateData = useCallback(
    (updater: (previous: CanvasDataDTO) => CanvasDataDTO, immediate = false) => {
      const id = canvasIdRef.current;
      if (!id) return;
      const next = updater(dataRef.current);
      if (next === dataRef.current) return;
      dataRef.current = next;
      setData(next);
      pendingDataRef.current = { id, data: next };
      if (immediate) {
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        void persistData();
      } else {
        scheduleSave();
      }
    },
    [persistData, scheduleSave],
  );

  const persistTitle = useCallback(async () => {
    const pending = pendingTitleRef.current;
    pendingTitleRef.current = null;
    if (!pending) return;
    const { id, title } = pending;
    try {
      const saved = await patchCanvas(id, { title });
      setCanvases((list) => list.map((item) => (item.id === id ? { ...item, title: saved.title } : item)));
      setCanvas((current) =>
        current && current.id === id
          ? { ...current, version: saved.version, updatedAt: saved.updatedAt, title: pendingTitleRef.current?.id === id ? current.title : saved.title }
          : current,
      );
    } catch (error) {
      if (!pendingTitleRef.current && canvasIdRef.current === id) pendingTitleRef.current = pending;
      toast.error(errorMessage(error, locale));
    }
  }, [locale, patchCanvas]);

  const updateTitle = (value: string) => {
    const id = canvasIdRef.current;
    if (!id) return;
    setCanvas((current) => (current && current.id === id ? { ...current, title: value } : current));
    setCanvases((list) => list.map((item) => (item.id === id ? { ...item, title: value } : item)));
    pendingTitleRef.current = { id, title: value };
    if (titleTimerRef.current) window.clearTimeout(titleTimerRef.current);
    titleTimerRef.current = window.setTimeout(() => {
      titleTimerRef.current = null;
      void persistTitle();
    }, 500);
  };

  const flushPending = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (titleTimerRef.current) {
      window.clearTimeout(titleTimerRef.current);
      titleTimerRef.current = null;
    }
    await Promise.all([persistData(), persistTitle()]);
  }, [persistData, persistTitle]);

  const selectCanvas = useCallback(
    async (id: string) => {
      // Save pending edits while canvasIdRef still points at the old Canvas.
      await flushPending();
      const seq = loadSeqRef.current + 1;
      loadSeqRef.current = seq;
      canvasIdRef.current = id;
      dataRef.current = EMPTY_DATA;
      setSelectedId(id);
      setSelectedCardId(null);
      setSelectedEdgeId(null);
      setConnectingFrom(null);
      setNotePickerOpen(false);
      setDeleteConfirm(false);
      try {
        const result = await apiFetch<{ canvas: CanvasDTO }>(`/api/negar/canvases/${id}`);
        if (loadSeqRef.current !== seq) return;
        canvasVersionRef.current = result.canvas.version;
        setCanvas(result.canvas);
        const nextData = result.canvas.data ?? EMPTY_DATA;
        dataRef.current = nextData;
        setData(nextData);
        setSaveState('idle');
      } catch (error) {
        if (loadSeqRef.current === seq) toast.error(errorMessage(error, locale));
      }
    },
    [flushPending, locale],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setListLoading(true);
    void (async () => {
      try {
        const result = await apiFetch<{ canvases: CanvasDTO[] }>('/api/negar/canvases');
        if (cancelled) return;
        setCanvases(result.canvases);
        const firstId = result.canvases.find((item) => item.id === canvasIdRef.current)?.id ?? result.canvases[0]?.id ?? null;
        if (firstId) void selectCanvas(firstId);
        else {
          canvasIdRef.current = null;
          setCanvas(null);
          setSelectedId(null);
          setData(EMPTY_DATA);
          dataRef.current = EMPTY_DATA;
        }
      } catch (error) {
        if (!cancelled) toast.error(errorMessage(error, locale));
      } finally {
        if (!cancelled) setListLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) return;
    void flushPending();
  }, [open, flushPending]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (titleTimerRef.current) window.clearTimeout(titleTimerRef.current);
      void flushPending();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createCanvas = async () => {
    try {
      const { canvas: created } = await apiFetch<{ canvas: CanvasDTO }>('/api/negar/canvases', {
        method: 'POST',
        body: { title: t('canvasDefaultName') },
      });
      setCanvases((list) => [...list, created]);
      await selectCanvas(created.id);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    }
  };

  const deleteCanvas = async () => {
    const targetId = canvasIdRef.current;
    if (!targetId) return;
    // Drop pending debounced saves for the Canvas being deleted instead of writing to another one.
    if (pendingDataRef.current?.id === targetId) {
      pendingDataRef.current = null;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    }
    if (pendingTitleRef.current?.id === targetId) {
      pendingTitleRef.current = null;
      if (titleTimerRef.current) {
        window.clearTimeout(titleTimerRef.current);
        titleTimerRef.current = null;
      }
    }
    if (canvasIdRef.current === targetId) await flushPending();
    try {
      await apiFetch(`/api/negar/canvases/${targetId}`, { method: 'DELETE' });
      const remaining = canvases.filter((item) => item.id !== targetId);
      setCanvases(remaining);
      setDeleteConfirm(false);
      toast.success(t('canvasDeletedToast'));
      if (canvasIdRef.current === targetId) {
        canvasIdRef.current = null;
        dataRef.current = EMPTY_DATA;
        if (remaining[0]) await selectCanvas(remaining[0].id);
        else {
          setCanvas(null);
          setSelectedId(null);
          setData(EMPTY_DATA);
        }
      }
    } catch (error) {
      toast.error(errorMessage(error, locale));
    }
  };

  /* ------------------------------ pan and zoom ----------------------------- */

  const zoomAt = useCallback(
    (clientX: number, clientY: number, factor: number) => {
      const surface = surfaceRef.current;
      if (!surface) return;
      const rect = surface.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      updateData((previous) => {
        const zoom = clampZoom(previous.viewport.zoom * factor);
        if (zoom === previous.viewport.zoom) return previous;
        const worldX = (px - previous.viewport.x) / previous.viewport.zoom;
        const worldY = (py - previous.viewport.y) / previous.viewport.zoom;
        return {
          ...previous,
          viewport: { zoom, x: Math.round(px - worldX * zoom), y: Math.round(py - worldY * zoom) },
        };
      });
    },
    [updateData],
  );

  const zoomButton = (factor: number) => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  };

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !open) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && !event.altKey) return;
      event.preventDefault();
      zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    surface.addEventListener('wheel', onWheel, { passive: false });
    return () => surface.removeEventListener('wheel', onWheel);
  }, [open, zoomAt, canvas?.id]);

  const onSurfacePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-canvas-card]') || target.closest('[data-canvas-ui]')) return;
    if (target.closest('[data-canvas-edge]')) return;
    setSelectedCardId(null);
    setSelectedEdgeId(null);
    const start = dataRef.current.viewport;
    dragRef.current = { mode: 'pan', startX: event.clientX, startY: event.clientY, originX: start.x, originY: start.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onSurfacePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.mode !== 'pan') return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    updateData((previous) => ({
      ...previous,
      viewport: { ...previous.viewport, x: Math.round(drag.originX + dx), y: Math.round(drag.originY + dy) },
    }));
  };

  const onSurfacePointerUp = () => {
    dragRef.current = null;
  };

  /* --------------------------------- cards --------------------------------- */

  const viewportCenter = (): { x: number; y: number } => {
    const surface = surfaceRef.current;
    const viewport = dataRef.current.viewport;
    if (!surface) return { x: 80, y: 80 };
    const rect = surface.getBoundingClientRect();
    const wiggle = (dataRef.current.cards.length % 6) * 26;
    return {
      x: Math.round((rect.width / 2 - viewport.x) / viewport.zoom - 130 + wiggle),
      y: Math.round((rect.height / 2 - viewport.y) / viewport.zoom - 60 + wiggle),
    };
  };

  const addCard = (card: Omit<CanvasCardDTO, 'id' | 'x' | 'y' | 'width' | 'height'> & Partial<Pick<CanvasCardDTO, 'width' | 'height'>>) => {
    const position = viewportCenter();
    const next: CanvasCardDTO = {
      width: 260,
      height: 130,
      ...card,
      id: newId('c'),
      x: position.x,
      y: position.y,
    };
    updateData((previous) => ({ ...previous, cards: [...previous.cards, next] }), true);
    setSelectedCardId(next.id);
    setMultiSelected([]);
    setSelectedEdgeId(null);
    return next;
  };

  const patchCard = (cardId: string, patch: Partial<CanvasCardDTO>, immediate = false) => {
    updateData(
      (previous) => ({
        ...previous,
        cards: previous.cards.map((card) => (card.id === cardId ? { ...card, ...patch } : card)),
      }),
      immediate,
    );
  };

  const removeCard = (cardId: string) => {
    updateData(
      (previous) => ({
        ...previous,
        cards: previous.cards.filter((card) => card.id !== cardId),
        edges: previous.edges.filter((edge) => edge.from !== cardId && edge.to !== cardId),
      }),
      true,
    );
    setSelectedCardId((current) => (current === cardId ? null : current));
    setMultiSelected((current) => current.filter((id) => id !== cardId));
    setConnectingFrom((current) => (current === cardId ? null : current));
  };

  const toggleMultiSelect = (cardId: string) => {
    setMultiSelected((current) =>
      current.includes(cardId) ? current.filter((id) => id !== cardId) : [...current, cardId],
    );
    setSelectedEdgeId(null);
  };

  const removeSelected = () => {
    if (selectedIds.length === 0) return;
    const ids = new Set(selectedIds);
    updateData(
      (previous) => ({
        ...previous,
        cards: previous.cards.filter((card) => !ids.has(card.id)),
        edges: previous.edges.filter((edge) => !ids.has(edge.from) && !ids.has(edge.to)),
      }),
      true,
    );
    setSelectedCardId(null);
    setMultiSelected([]);
    setConnectingFrom((current) => (current && ids.has(current) ? null : current));
  };

  const alignSelected = (mode: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => {
    const cards = dataRef.current.cards.filter((card) => selectedIds.includes(card.id));
    if (cards.length < 2) return;
    const minX = Math.min(...cards.map((card) => card.x));
    const maxX = Math.max(...cards.map((card) => card.x + card.width));
    const minY = Math.min(...cards.map((card) => card.y));
    const maxY = Math.max(...cards.map((card) => card.y + card.height));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const ids = new Set(cards.map((card) => card.id));
    updateData(
      (previous) => ({
        ...previous,
        cards: previous.cards.map((card) => {
          if (!ids.has(card.id)) return card;
          if (mode === 'left') return { ...card, x: Math.round(minX) };
          if (mode === 'right') return { ...card, x: Math.round(maxX - card.width) };
          if (mode === 'hcenter') return { ...card, x: Math.round(cx - card.width / 2) };
          if (mode === 'top') return { ...card, y: Math.round(minY) };
          if (mode === 'bottom') return { ...card, y: Math.round(maxY - card.height) };
          return { ...card, y: Math.round(cy - card.height / 2) };
        }),
      }),
      true,
    );
  };

  const distributeSelected = (axis: 'h' | 'v') => {
    const cards = dataRef.current.cards.filter((card) => selectedIds.includes(card.id));
    if (cards.length < 3) return;
    const sorted = [...cards].sort((a, b) => (axis === 'h' ? a.x - b.x : a.y - b.y));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSize = sorted.reduce((sum, card) => sum + (axis === 'h' ? card.width : card.height), 0);
    const span = axis === 'h' ? last.x + last.width - first.x : last.y + last.height - first.y;
    const gap = (span - totalSize) / (sorted.length - 1);
    let cursor = axis === 'h' ? first.x : first.y;
    const positions = new Map<string, number>();
    for (const card of sorted) {
      positions.set(card.id, Math.round(cursor));
      cursor += (axis === 'h' ? card.width : card.height) + gap;
    }
    updateData(
      (previous) => ({
        ...previous,
        cards: previous.cards.map((card) => {
          const pos = positions.get(card.id);
          if (pos === undefined) return card;
          return axis === 'h' ? { ...card, x: pos } : { ...card, y: pos };
        }),
      }),
      true,
    );
  };

  const addGroup = () => {
    const selectedCards = dataRef.current.cards.filter((card) => selectedIds.includes(card.id));
    const baseGroup: CanvasGroupDTO =
      selectedCards.length > 0
        ? {
            id: newId('g'),
            title: t('canvasGroupDefault'),
            x: Math.min(...selectedCards.map((card) => card.x)) - 30,
            y: Math.min(...selectedCards.map((card) => card.y)) - 44,
            width: Math.max(...selectedCards.map((card) => card.x + card.width)) - Math.min(...selectedCards.map((card) => card.x)) + 60,
            height: Math.max(...selectedCards.map((card) => card.y + card.height)) - Math.min(...selectedCards.map((card) => card.y)) + 74,
            color: CARD_COLORS[Math.floor(Math.random() * CARD_COLORS.length)],
          }
        : {
            id: newId('g'),
            title: t('canvasGroupDefault'),
            x: 40,
            y: 40,
            width: 420,
            height: 300,
            color: CARD_COLORS[2],
          };
    updateData((previous) => ({ ...previous, groups: [...(previous.groups ?? []), baseGroup] }), true);
    setMultiSelected([]);
  };

  const removeGroup = (groupId: string) => {
    updateData((previous) => ({ ...previous, groups: (previous.groups ?? []).filter((group) => group.id !== groupId) }), true);
  };

  const exportCanvas = (format: 'svg' | 'png') => {
    const cards = dataRef.current.cards;
    const edges = dataRef.current.edges;
    if (cards.length === 0) return;
    const pad = 40;
    const minX = Math.min(...cards.map((card) => card.x)) - pad;
    const minY = Math.min(...cards.map((card) => card.y)) - pad;
    const maxX = Math.max(...cards.map((card) => card.x + card.width)) + pad;
    const maxY = Math.max(...cards.map((card) => card.y + card.height)) + pad;
    const width = Math.max(200, maxX - minX);
    const height = Math.max(150, maxY - minY);
    const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const byId = new Map(cards.map((card) => [card.id, card]));
    const parts: string[] = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}">`);
    parts.push(`<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#f8fafc"/>`);
    for (const group of dataRef.current.groups ?? []) {
      parts.push(`<rect x="${group.x}" y="${group.y}" width="${group.width}" height="${group.height}" rx="18" fill="${group.color ?? '#7c3aed'}14" stroke="${group.color ?? '#7c3aed'}55" stroke-width="1.5"/>`);
      parts.push(`<text x="${group.x + 14}" y="${group.y + 24}" font-family="sans-serif" font-size="13" font-weight="700" fill="${group.color ?? '#7c3aed'}">${escapeXml(group.title)}</text>`);
    }
    for (const edge of edges) {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (!from || !to) continue;
      parts.push(`<path d="${edgePath(from, to).d}" fill="none" stroke="#0f766e" stroke-width="2"/>`);
    }
    for (const card of cards) {
      const accent = card.color ?? CARD_COLORS[0];
      const title =
        card.type === 'note'
          ? notesById.get(card.noteId ?? '')?.title || 'Note'
          : card.title || card.fileName || (card.type === 'text' ? card.text ?? '' : card.linkUrl ?? '');
      parts.push(`<rect x="${card.x}" y="${card.y}" width="${card.width}" height="${card.height}" rx="12" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>`);
      parts.push(`<rect x="${card.x}" y="${card.y}" width="${card.width}" height="30" rx="12" fill="${accent}1a"/>`);
      parts.push(`<text x="${card.x + 12}" y="${card.y + 20}" font-family="sans-serif" font-size="12" font-weight="700" fill="${accent}">${escapeXml((title || 'Card').slice(0, 60))}</text>`);
      const body = card.type === 'text' ? card.text ?? '' : card.type === 'link' ? card.linkUrl ?? '' : card.type === 'note' ? (noteDetails[card.noteId ?? '']?.contentMarkdown ?? '') : card.fileName ?? '';
      const lines = body.replace(/\s+/g, ' ').trim().slice(0, 180).match(/.{1,42}(\s|$)/g)?.slice(0, 5) ?? [];
      lines.forEach((line, index) => {
        parts.push(`<text x="${card.x + 12}" y="${card.y + 50 + index * 16}" font-family="sans-serif" font-size="11" fill="#475569">${escapeXml(line.trim())}</text>`);
      });
    }
    parts.push('</svg>');
    const svg = parts.join('');
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const baseName = (canvas?.title || 'canvas').replace(/[\\/:*?"<>|]+/g, '-');
    if (format === 'svg') {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${baseName}.svg`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(t('canvasExportedToast'));
      return;
    }
    const image = new Image();
    const url = URL.createObjectURL(blob);
    image.onload = () => {
      const scale = 2;
      const surface = document.createElement('canvas');
      surface.width = width * scale;
      surface.height = height * scale;
      const ctx = surface.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(image, 0, 0, width, height);
        surface.toBlob((png) => {
          if (png) {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(png);
            link.download = `${baseName}.png`;
            link.click();
            URL.revokeObjectURL(link.href);
            toast.success(t('canvasExportedToast'));
          }
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
  };

  const removeEdge = (edgeId: string) => {
    updateData((previous) => ({ ...previous, edges: previous.edges.filter((edge) => edge.id !== edgeId) }), true);
    setSelectedEdgeId((current) => (current === edgeId ? null : current));
  };

  const completeConnection = (targetId: string) => {
    if (!connectingFrom || connectingFrom === targetId) {
      setConnectingFrom(null);
      return;
    }
    const exists = dataRef.current.edges.some(
      (edge) =>
        (edge.from === connectingFrom && edge.to === targetId) ||
        (edge.from === targetId && edge.to === connectingFrom),
    );
    if (!exists) {
      const edge: CanvasEdgeDTO = { id: newId('e'), from: connectingFrom, to: targetId };
      updateData((previous) => ({ ...previous, edges: [...previous.edges, edge] }), true);
    }
    setConnectingFrom(null);
  };

  const startCardDrag = (event: React.PointerEvent<HTMLDivElement>, card: CanvasCardDTO) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const target = event.target as HTMLElement;
    if (target.closest('button, input, textarea, a, [data-no-drag]')) return;
    if (event.shiftKey) {
      toggleMultiSelect(card.id);
      return;
    }
    setSelectedCardId(card.id);
    setSelectedEdgeId(null);
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = card.x;
    const originY = card.y;
    const movingIds = multiSelected.includes(card.id) ? selectedIds : [card.id];
    const movingOrigins = dataRef.current.cards
      .filter((item) => movingIds.includes(item.id))
      .map((item) => ({ id: item.id, x: item.x, y: item.y }));
    const zoom = dataRef.current.viewport.zoom;
    let moved = false;
    const onMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / zoom;
      const dy = (moveEvent.clientY - startY) / zoom;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      if (movingOrigins.length > 1) {
        const origins = new Map(movingOrigins.map((item) => [item.id, item]));
        updateData((previous) => ({
          ...previous,
          cards: previous.cards.map((item) => {
            const origin = origins.get(item.id);
            return origin ? { ...item, x: Math.round(origin.x + dx), y: Math.round(origin.y + dy) } : item;
          }),
        }));
      } else {
        patchCard(card.id, { x: Math.round(originX + dx), y: Math.round(originY + dy) });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) scheduleSave();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startCardResize = (event: React.PointerEvent<HTMLButtonElement>, card: CanvasCardDTO) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const originW = card.width;
    const originH = card.height;
    const zoom = dataRef.current.viewport.zoom;
    const rtlSign = document.dir === 'rtl' ? -1 : 1;
    const onMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - startX) * rtlSign) / zoom;
      const dy = (moveEvent.clientY - startY) / zoom;
      patchCard(card.id, {
        width: Math.max(150, Math.min(1200, Math.round(originW + dx))),
        height: Math.max(80, Math.min(900, Math.round(originH + dy))),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      scheduleSave();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Keyboard: Delete removes the selected card or edge; Esc cancels connection/selection.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === 'Escape') {
        if (connectingFrom) setConnectingFrom(null);
        else if (notePickerOpen) setNotePickerOpen(false);
        else {
          setSelectedCardId(null);
          setSelectedEdgeId(null);
        }
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (dataRef.current.cards.some((card) => selectedCardId === card.id) || multiSelected.length > 0) {
          event.preventDefault();
          if (multiSelected.length > 0 || selectedCardId) {
            const ids = new Set([...(selectedCardId ? [selectedCardId] : []), ...multiSelected]);
            updateData(
              (previous) => ({
                ...previous,
                cards: previous.cards.filter((card) => !ids.has(card.id)),
                edges: previous.edges.filter((edge) => !ids.has(edge.from) && !ids.has(edge.to)),
              }),
              true,
            );
            setSelectedCardId(null);
            setMultiSelected([]);
          }
        } else if (selectedEdgeId) {
          event.preventDefault();
          removeEdge(selectedEdgeId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectingFrom, multiSelected, notePickerOpen, open, selectedCardId, selectedEdgeId]);

  const handleImageFile = async (file: File | null) => {
    if (!file || uploadingImage) return;
    setUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const { asset } = await apiFetch<{ asset: CanvasAssetDTO }>('/api/negar/canvas-assets', {
        method: 'POST',
        formData,
      });
      addCard({ type: 'image', url: asset.url, fileName: asset.fileName, title: asset.fileName, width: 280, height: 200 });
    } catch (error) {
      toast.error(`${t('canvasImageUploadError')} ${errorMessage(error, locale)}`);
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const filteredNotes = useMemo(() => {
    const query = noteQuery.trim().toLocaleLowerCase(locale === 'fa' ? 'fa' : 'en');
    const list = query ? notes.filter((note) => note.title.toLocaleLowerCase(locale === 'fa' ? 'fa' : 'en').includes(query)) : notes;
    return list.slice(0, 30);
  }, [locale, noteQuery, notes]);

  const openNote = (noteId: string) => {
    if (!notesById.has(noteId)) {
      toast.error(t('canvasMissingNote'));
      return;
    }
    useUiStore.getState().openNote(noteId);
    onOpenChange(false);
  };

  if (!open) return null;

  const viewport = data.viewport;
  const cardsById = new Map(data.cards.map((card) => [card.id, card]));

  const saveBadge =
    saveState === 'saving' ? (
      <span className="flex items-center gap-1 text-[12.5px] text-muted">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
        {t('canvasSaving')}
      </span>
    ) : saveState === 'saved' ? (
      <span className="flex items-center gap-1 text-[12.5px] text-emerald-600">
        <Check className="h-3 w-3" aria-hidden />
        {t('canvasSaved')}
      </span>
    ) : saveState === 'error' ? (
      <button
        type="button"
        onClick={() => {
          if (pendingDataRef.current) void persistData();
          if (pendingTitleRef.current) void persistTitle();
        }}
        title={t('retry')}
        className="rounded-md px-1 text-[12.5px] font-medium text-danger underline-offset-2 hover:underline"
      >
        {t('canvasSaveError')} · {t('retry')}
      </button>
    ) : null;

  const toolbarButton =
    'flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[12.5px] font-medium text-ink/85 transition hover:bg-primary-soft hover:text-primary-strong disabled:opacity-40';

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('canvasTitle')}
      size="full"
      headerIcon={<Workflow className="h-4.5 w-4.5" aria-hidden />}
    >
      <div className="flex h-[70vh] min-h-[440px] gap-4">
        {/* Canvas list */}
        <aside className="hidden w-48 shrink-0 flex-col border-e border-line pe-3 sm:flex">
          <Button variant="soft" size="sm" onClick={() => void createCanvas()} className="mb-2 w-full">
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {t('canvasNew')}
          </Button>
          <div className="scrollbar-thin min-h-0 flex-1 space-y-1 overflow-y-auto">
            {listLoading && canvases.length === 0 ? (
              <p className="px-2 py-3 text-[12.5px] text-muted">{t('baseLoading')}</p>
            ) : null}
            {canvases.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === selectedId) return;
                  void selectCanvas(item.id);
                }}
                className={`flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-start text-[12px] transition ${
                  item.id === selectedId
                    ? 'bg-primary-soft font-semibold text-primary-strong'
                    : 'text-ink/80 hover:bg-surface-2'
                }`}
              >
                <Workflow className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden />
                <span className="truncate">{item.title || t('canvasDefaultName')}</span>
              </button>
            ))}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {!canvas ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
                <Workflow className="h-5 w-5" aria-hidden />
              </span>
              <p className="mt-3 text-sm font-semibold text-ink">{t('canvasEmptyTitle')}</p>
              <p className="mt-1 max-w-sm text-xs leading-6 text-muted">{t('canvasEmptyBody')}</p>
              <Button variant="primary" className="mt-4" onClick={() => void createCanvas()}>
                <Plus className="h-4 w-4" aria-hidden />
                {t('canvasNew')}
              </Button>
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <input
                    value={canvas.title}
                    placeholder={t('canvasTitlePlaceholder')}
                    aria-label={t('canvasTitlePlaceholder')}
                    onChange={(event) => updateTitle(event.target.value)}
                    onBlur={() => {
                      if (!canvas.title.trim()) updateTitle(t('canvasDefaultName'));
                    }}
                    className="w-full border-none bg-transparent px-0 py-0.5 text-base font-bold text-ink outline-none placeholder:text-muted/50"
                  />
                </div>
                {saveBadge}
                <Button variant="ghost" size="sm" onClick={() => setDeleteConfirm(true)} aria-label={t('canvasDeleteTitle')}>
                  <Trash2 className="h-3.5 w-3.5 text-danger" aria-hidden />
                </Button>
              </div>

              {deleteConfirm ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                  <span className="min-w-0 flex-1">
                    {t('canvasDeleteBody', { name: canvas.title || t('canvasDefaultName') })}
                  </span>
                  <Button variant="danger" size="sm" onClick={() => void deleteCanvas()}>
                    {t('delete')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleteConfirm(false)}>
                    {t('cancel')}
                  </Button>
                </div>
              ) : null}

              {/* Toolbar */}
              <div className="mt-2 flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-2/60 p-1" role="toolbar">
                <button type="button" className={toolbarButton} onClick={() => setNotePickerOpen((value) => !value)}>
                  <StickyNote className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {t('canvasAddNote')}
                </button>
                <button
                  type="button"
                  className={toolbarButton}
                  onClick={() => addCard({ type: 'text', text: '', title: '', width: 240, height: 130 })}
                >
                  <Type className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {t('canvasAddText')}
                </button>
                <button
                  type="button"
                  className={toolbarButton}
                  disabled={uploadingImage}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadingImage ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5 text-primary" aria-hidden />
                  )}
                  {t('canvasAddImage')}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
                  className="hidden"
                  onChange={(event) => void handleImageFile(event.target.files?.[0] ?? null)}
                />
                <button
                  type="button"
                  className={toolbarButton}
                  onClick={() => addCard({ type: 'link', linkUrl: 'https://', title: '', width: 240, height: 110 })}
                >
                  <ExternalLink className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {t('canvasAddLink')}
                </button>
                <button type="button" className={toolbarButton} onClick={addGroup}>
                  <Group className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {t('canvasAddGroup')}
                </button>
                <button type="button" className={toolbarButton} onClick={() => exportCanvas('svg')}>
                  <Download className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {t('canvasExportSvg')}
                </button>
                <button type="button" className={toolbarButton} onClick={() => exportCanvas('png')}>
                  <Download className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {t('canvasExportPng')}
                </button>
                <label className="relative flex items-center">
                  <Search className="pointer-events-none absolute start-2 h-3 w-3 text-muted" aria-hidden />
                  <input
                    value={cardQuery}
                    onChange={(event) => setCardQuery(event.target.value)}
                    placeholder={t('canvasSearchPlaceholder')}
                    aria-label={t('canvasSearchPlaceholder')}
                    className="h-7 w-36 rounded-lg border border-line bg-surface ps-7 pe-2 text-[12.5px] text-ink outline-none focus:border-primary"
                  />
                </label>

                <span className="ms-auto flex items-center gap-0.5">
                  <button type="button" className={toolbarButton} aria-label={t('canvasZoomOut')} onClick={() => zoomButton(1 / 1.15)}>
                    <ZoomOut className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="min-w-12 rounded-lg px-1.5 py-1.5 text-center text-[12.5px] font-semibold tabular-nums text-muted hover:bg-surface"
                    dir="ltr"
                    onClick={() => zoomButton(1 / viewport.zoom)}
                    title={t('canvasResetZoom')}
                  >
                    {Math.round(viewport.zoom * 100)}%
                  </button>
                  <button type="button" className={toolbarButton} aria-label={t('canvasZoomIn')} onClick={() => zoomButton(1.15)}>
                    <ZoomIn className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={toolbarButton}
                    aria-label={t('canvasResetZoom')}
                    onClick={() => updateData((previous) => ({ ...previous, viewport: { x: 0, y: 0, zoom: 1 } }), true)}
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden />
                    <span className="hidden lg:inline">{t('canvasResetZoom')}</span>
                  </button>
                </span>
              </div>

              {selectedIds.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1 rounded-xl border border-primary/25 bg-primary-soft/60 p-1.5">
                  <span className="px-1.5 text-[12.5px] font-semibold text-primary-strong">
                    {t('canvasMultiSelected', { count: selectedIds.length })}
                  </span>
                  {([
                    ['left', <AlignHorizontalJustifyStart className="h-3.5 w-3.5" aria-hidden />, 'canvasAlignLeft'],
                    ['hcenter', <AlignHorizontalJustifyCenter className="h-3.5 w-3.5" aria-hidden />, 'canvasAlignCenter'],
                    ['right', <AlignHorizontalJustifyEnd className="h-3.5 w-3.5" aria-hidden />, 'canvasAlignRight'],
                    ['top', <AlignVerticalJustifyStart className="h-3.5 w-3.5" aria-hidden />, 'canvasAlignTop'],
                    ['vcenter', <AlignVerticalJustifyCenter className="h-3.5 w-3.5" aria-hidden />, 'canvasAlignMiddle'],
                    ['bottom', <AlignVerticalJustifyEnd className="h-3.5 w-3.5" aria-hidden />, 'canvasAlignBottom'],
                  ] as Array<[Parameters<typeof alignSelected>[0], React.ReactNode, string]>).map(([mode, icon, labelKey]) => (
                    <button
                      key={mode}
                      type="button"
                      title={t(labelKey as never)}
                      aria-label={t(labelKey as never)}
                      disabled={selectedIds.length < 2}
                      onClick={() => alignSelected(mode)}
                      className="rounded-lg p-1.5 text-ink/80 hover:bg-surface disabled:opacity-35"
                    >
                      {icon}
                    </button>
                  ))}
                  <button
                    type="button"
                    title={t('canvasDistributeH')}
                    aria-label={t('canvasDistributeH')}
                    disabled={selectedIds.length < 3}
                    onClick={() => distributeSelected('h')}
                    className="rounded-lg p-1.5 text-ink/80 hover:bg-surface disabled:opacity-35"
                  >
                    <MoveHorizontal className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    title={t('canvasDistributeV')}
                    aria-label={t('canvasDistributeV')}
                    disabled={selectedIds.length < 3}
                    onClick={() => distributeSelected('v')}
                    className="rounded-lg p-1.5 text-ink/80 hover:bg-surface disabled:opacity-35"
                  >
                    <MoveVertical className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-primary/20" aria-hidden />
                  <span className="px-1 text-[12px] text-muted">{t('canvasCardColor')}</span>
                  {CARD_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={`${t('canvasCardColor')} ${color}`}
                      onClick={() => {
                        const ids = new Set(selectedIds);
                        updateData(
                          (previous) => ({
                            ...previous,
                            cards: previous.cards.map((card) => (ids.has(card.id) ? { ...card, color } : card)),
                          }),
                          true,
                        );
                      }}
                      className="h-4 w-4 rounded-full border border-white shadow"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={removeSelected}
                    className="ms-auto flex items-center gap-1 rounded-lg px-2 py-1 text-[12.5px] font-medium text-danger hover:bg-danger-soft"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    {t('canvasDeleteCard')}
                  </button>
                </div>
              ) : null}

              {/* Note picker */}
              {notePickerOpen ? (
                <div data-canvas-ui className="mt-2 rounded-xl border border-line bg-surface p-2 shadow-sm">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="flex items-center gap-1 text-[12.5px] font-semibold text-muted">
                      <Search className="h-3.5 w-3.5" aria-hidden />
                      {t('canvasPickNote')}
                    </span>
                    <input
                      autoFocus
                      value={noteQuery}
                      onChange={(event) => setNoteQuery(event.target.value)}
                      placeholder={t('canvasNoteSearchPlaceholder')}
                      className="field-input !w-auto flex-1 !py-1 text-[12px]"
                    />
                    <button
                      type="button"
                      aria-label={t('close')}
                      className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink"
                      onClick={() => setNotePickerOpen(false)}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                  <div className="scrollbar-thin max-h-36 space-y-0.5 overflow-y-auto">
                    {filteredNotes.length === 0 ? (
                      <p className="px-2 py-2 text-[12.5px] text-muted">{t('canvasNoNotes')}</p>
                    ) : (
                      filteredNotes.map((note) => (
                        <button
                          key={note.id}
                          type="button"
                          onClick={() => {
                            addCard({ type: 'note', noteId: note.id, title: note.title, width: 260, height: 110 });
                            setNotePickerOpen(false);
                            setNoteQuery('');
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-[12px] text-ink hover:bg-surface-2"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                          <span className="truncate">{note.title || t('untitled')}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              ) : null}

              {connectingFrom ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary-soft px-3 py-1.5 text-[12.5px] text-primary-strong">
                  <span>
                    {t('canvasConnectingFrom', {
                      name: cardsById.get(connectingFrom)?.title || t('baseNoValues'),
                    })}{' '}
                    {t('canvasConnectHint')}
                  </span>
                  <button type="button" className="rounded-md p-1 hover:bg-primary/10" onClick={() => setConnectingFrom(null)} aria-label={t('cancel')}>
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </div>
              ) : null}

              {/* Surface */}
              <div
                ref={surfaceRef}
                className="canvas-surface relative mt-2 min-h-0 flex-1 cursor-grab overflow-hidden rounded-xl border border-line bg-surface-2/30 active:cursor-grabbing"
                onPointerDown={onSurfacePointerDown}
                onPointerMove={onSurfacePointerMove}
                onPointerUp={onSurfacePointerUp}
                onPointerCancel={onSurfacePointerUp}
              >
                {data.cards.length === 0 ? (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center text-xs text-muted">
                    <p className="font-medium">{t('canvasEmptyHint')}</p>
                    <p className="text-[12.5px]">{t('canvasHint')}</p>
                  </div>
                ) : null}

                <div
                  className="absolute start-0 top-0"
                  style={{
                    transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
                    transformOrigin: '0 0',
                  }}
                >
                  {/* Groups */}
                  {(data.groups ?? []).map((group) => (
                    <div
                      key={group.id}
                      data-canvas-ui
                      className="absolute rounded-2xl border-2 border-dashed"
                      style={{
                        left: group.x,
                        top: group.y,
                        width: group.width,
                        height: group.height,
                        borderColor: `${group.color ?? CARD_COLORS[2]}66`,
                        backgroundColor: `${group.color ?? CARD_COLORS[2]}0d`,
                      }}
                    >
                      <div className="flex items-center gap-1 px-2.5 pt-1.5">
                        <input
                          value={group.title}
                          aria-label={t('canvasGroups')}
                          onPointerDown={(event) => event.stopPropagation()}
                          onChange={(event) => {
                            const title = event.target.value;
                            updateData((previous) => ({
                              ...previous,
                              groups: (previous.groups ?? []).map((item) => (item.id === group.id ? { ...item, title } : item)),
                            }));
                          }}
                          className="min-w-0 flex-1 bg-transparent text-[12px] font-bold outline-none"
                          style={{ color: group.color ?? CARD_COLORS[2] }}
                        />
                        <button
                          type="button"
                          aria-label={t('canvasRemoveGroup')}
                          title={t('canvasRemoveGroup')}
                          onClick={() => removeGroup(group.id)}
                          className="rounded-md p-0.5 text-muted hover:bg-danger-soft hover:text-danger"
                        >
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Edges */}
                  <svg className="pointer-events-none absolute start-0 top-0 overflow-visible" width="1" height="1" aria-hidden>
                    <defs>
                      <marker id="negar-canvas-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                        <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--primary)" />
                      </marker>
                    </defs>
                    {data.edges.map((edge) => {
                      const from = cardsById.get(edge.from);
                      const to = cardsById.get(edge.to);
                      if (!from || !to) return null;
                      const path = edgePath(from, to);
                      const selected = selectedEdgeId === edge.id;
                      return (
                        <g key={edge.id}>
                          <path
                            d={path.d}
                            fill="none"
                            stroke={selected ? 'var(--accent)' : 'var(--primary)'}
                            strokeWidth={selected ? 3 : 2}
                            markerEnd="url(#negar-canvas-arrow)"
                          />
                          <path
                            data-canvas-edge
                            d={path.d}
                            fill="none"
                            stroke="transparent"
                            strokeWidth={16}
                            className="pointer-events-auto cursor-pointer"
                            onPointerDown={(event) => {
                              event.stopPropagation();
                              setSelectedEdgeId(edge.id);
                              setSelectedCardId(null);
                            }}
                          />
                        </g>
                      );
                    })}
                  </svg>
                  {selectedEdgeId
                    ? (() => {
                        const edge = data.edges.find((item) => item.id === selectedEdgeId);
                        const from = edge ? cardsById.get(edge.from) : undefined;
                        const to = edge ? cardsById.get(edge.to) : undefined;
                        if (!edge || !from || !to) return null;
                        const path = edgePath(from, to);
                        return (
                          <button
                            type="button"
                            data-canvas-ui
                            aria-label={t('canvasDeleteEdge')}
                            title={t('canvasDeleteEdge')}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={() => removeEdge(edge.id)}
                            className="absolute z-20 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-danger/40 bg-surface text-danger shadow"
                            style={{ left: path.mx, top: path.my }}
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        );
                      })()
                    : null}

                  {/* Cards */}
                  {data.cards.map((card) => {
                    const selected = selectedIds.includes(card.id);
                    const isConnecting = Boolean(connectingFrom);
                    const query = cardQuery.trim().toLocaleLowerCase(locale === 'fa' ? 'fa' : 'en');
                    const preview = card.type === 'note' ? noteDetails[card.noteId ?? '']?.contentMarkdown ?? '' : '';
                    const cardTitle =
                      card.type === 'note'
                        ? notesById.get(card.noteId ?? '')?.title ?? ''
                        : card.title ?? card.fileName ?? '';
                    const matchesQuery =
                      !query ||
                      `${cardTitle} ${card.text ?? ''} ${card.linkUrl ?? ''} ${preview}`
                        .toLocaleLowerCase(locale === 'fa' ? 'fa' : 'en')
                        .includes(query);
                    return (
                      <div
                        key={card.id}
                        data-canvas-card
                        onPointerDown={(event) => {
                          if (event.shiftKey) {
                            event.stopPropagation();
                            toggleMultiSelect(card.id);
                            return;
                          }
                          setSelectedCardId(card.id);
                          setSelectedEdgeId(null);
                          if (isConnecting) event.stopPropagation();
                        }}
                        className={`canvas-card absolute flex flex-col rounded-xl border bg-surface text-ink transition-opacity ${
                          selected ? 'border-primary ring-2 ring-primary/25' : 'border-line'
                        } ${matchesQuery ? '' : 'opacity-15'}`}
                        style={{
                          left: card.x,
                          top: card.y,
                          width: card.width,
                          height: card.height,
                          backgroundColor: card.color ? `${card.color}0d` : undefined,
                          borderColor: selected ? undefined : card.color ? `${card.color}88` : undefined,
                        }}
                      >
                        {/* Card header / drag handle */}
                        <div
                          onPointerDown={(event) => startCardDrag(event, card)}
                          className="flex cursor-move items-center gap-1 rounded-t-xl border-b border-line bg-surface-2/80 px-2 py-1.5"
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded" style={{ backgroundColor: `${CARD_COLORS[0]}22`, color: CARD_COLORS[0] }} aria-hidden>
                            {card.type === 'note' ? (
                              <FileText className="h-2.5 w-2.5" />
                            ) : card.type === 'text' ? (
                              <Type className="h-2.5 w-2.5" />
                            ) : card.type === 'image' ? (
                              <ImageIcon className="h-2.5 w-2.5" />
                            ) : (
                              <ExternalLink className="h-2.5 w-2.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-muted">
                            {card.type === 'note'
                              ? notesById.get(card.noteId ?? '')?.title || t('canvasMissingNote')
                              : card.type === 'image'
                                ? card.fileName || t('canvasAddImage')
                                : card.type === 'link'
                                  ? card.title || t('canvasAddLink')
                                  : t('canvasAddText')}
                          </span>
                          {isConnecting && connectingFrom !== card.id ? (
                            <button
                              type="button"
                              data-no-drag
                              aria-label={t('canvasConnect')}
                              title={t('canvasConnect')}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                completeConnection(card.id);
                              }}
                              className="rounded-md bg-primary px-1.5 py-0.5 text-[12px] font-semibold text-white hover:bg-primary-strong"
                            >
                              {t('canvasDone')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              data-no-drag
                              aria-label={t('canvasConnect')}
                              title={t('canvasConnect')}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                setConnectingFrom(card.id);
                              }}
                              className="rounded-md p-0.5 text-muted hover:bg-surface hover:text-primary"
                            >
                              <Link2 className="h-3 w-3" aria-hidden />
                            </button>
                          )}
                          <button
                            type="button"
                            data-no-drag
                            aria-label={t('canvasDeleteCard')}
                            title={t('canvasDeleteCard')}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.stopPropagation();
                              removeCard(card.id);
                            }}
                            className="rounded-md p-0.5 text-muted hover:bg-danger-soft hover:text-danger"
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        </div>

                        {/* Card body */}
                        <div className="min-h-0 flex-1 overflow-auto p-2">
                          {card.type === 'note' ? (
                            <div className="flex h-full flex-col gap-1.5">
                              <p className="min-w-0 break-words text-[12px] font-semibold leading-5 text-ink">
                                {notesById.get(card.noteId ?? '')?.title || t('canvasMissingNote')}
                              </p>
                              {(() => {
                                const detail = noteDetails[card.noteId ?? ''];
                                const plain = detail
                                  ? detail.contentMarkdown.replace(/^#{1,6}\s+/gm, '').replace(/[*_`>\-\[\]()]/g, '').replace(/\s+/g, ' ').trim()
                                  : '';
                                return (
                                  <p className="line-clamp-4 whitespace-pre-wrap text-[12.5px] leading-5 text-muted">
                                    {plain ? plain.slice(0, 240) : t('canvasPreviewEmpty')}
                                  </p>
                                );
                              })()}
                              <button
                                type="button"
                                data-no-drag
                                disabled={!notesById.has(card.noteId ?? '')}
                                onPointerDown={(event) => event.stopPropagation()}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  if (card.noteId) openNote(card.noteId);
                                }}
                                className="mt-auto inline-flex w-fit items-center gap-1 rounded-lg bg-primary-soft px-2 py-1 text-[12px] font-semibold text-primary-strong hover:bg-primary/15 disabled:opacity-40"
                              >
                                <FileText className="h-3 w-3" aria-hidden />
                                {t('canvasOpenNote')}
                              </button>
                            </div>
                          ) : card.type === 'text' ? (
                            <textarea
                              data-no-drag
                              value={card.text ?? ''}
                              placeholder={t('canvasTextPlaceholder')}
                              aria-label={t('canvasTextPlaceholder')}
                              onPointerDown={(event) => event.stopPropagation()}
                              onChange={(event) => patchCard(card.id, { text: event.target.value })}
                              className="h-full w-full resize-none rounded-md border border-transparent bg-transparent text-[12px] leading-5 text-ink outline-none placeholder:text-muted/60 focus:border-line focus:bg-surface-2/50 focus:p-1"
                            />
                          ) : card.type === 'image' ? (
                            card.url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={card.url}
                                alt={card.fileName || t('canvasAddImage')}
                                loading="lazy"
                                draggable={false}
                                className="h-full w-full rounded-md object-contain"
                              />
                            ) : null
                          ) : (
                            <div className="flex h-full flex-col gap-1.5">
                              <input
                                data-no-drag
                                value={card.title ?? ''}
                                placeholder={t('canvasLinkTitlePlaceholder')}
                                aria-label={t('canvasLinkTitlePlaceholder')}
                                onPointerDown={(event) => event.stopPropagation()}
                                onChange={(event) => patchCard(card.id, { title: event.target.value })}
                                className="w-full rounded-md border border-line bg-surface-2/50 px-1.5 py-1 text-[12px] font-medium text-ink outline-none focus:border-primary"
                              />
                              <input
                                data-no-drag
                                dir="ltr"
                                value={card.linkUrl ?? ''}
                                placeholder={t('canvasLinkUrlPlaceholder')}
                                aria-label={t('canvasLinkUrlPlaceholder')}
                                onPointerDown={(event) => event.stopPropagation()}
                                onChange={(event) => patchCard(card.id, { linkUrl: event.target.value })}
                                className="w-full rounded-md border border-line bg-surface-2/50 px-1.5 py-1 text-[12.5px] text-ink outline-none focus:border-primary"
                              />
                              {card.linkUrl && /^https?:\/\//i.test(card.linkUrl) ? (
                                <a
                                  data-no-drag
                                  href={card.linkUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onPointerDown={(event) => event.stopPropagation()}
                                  className="mt-auto inline-flex w-fit items-center gap-1 rounded-lg bg-primary-soft px-2 py-1 text-[12px] font-semibold text-primary-strong hover:bg-primary/15"
                                >
                                  <ExternalLink className="h-3 w-3" aria-hidden />
                                  {t('canvasLinkOpen')}
                                </a>
                              ) : null}
                            </div>
                          )}
                        </div>

                        {/* Resize handle */}
                        <button
                          type="button"
                          data-no-drag
                          aria-label={t('canvasResetZoom')}
                          tabIndex={-1}
                          onPointerDown={(event) => startCardResize(event, card)}
                          className="absolute bottom-0 end-0 h-4 w-4 cursor-nwse-resize rounded-ee-xl rounded-ts-md bg-transparent"
                        >
                          <span className="absolute bottom-1 end-1 h-2 w-2 border-b-2 border-e-2 border-muted/50" aria-hidden />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Minimap */}
                {data.cards.length > 0 ? (() => {
                  const mapW = 140;
                  const mapH = 88;
                  const padMap = 120;
                  const minX = Math.min(...data.cards.map((card) => card.x)) - padMap;
                  const minY = Math.min(...data.cards.map((card) => card.y)) - padMap;
                  const maxX = Math.max(...data.cards.map((card) => card.x + card.width)) + padMap;
                  const maxY = Math.max(...data.cards.map((card) => card.y + card.height)) + padMap;
                  const scale = Math.min(mapW / Math.max(1, maxX - minX), mapH / Math.max(1, maxY - minY));
                  const surfaceRect = surfaceRef.current?.getBoundingClientRect();
                  return (
                    <div
                      data-canvas-ui
                      aria-label={t('canvasMinimap')}
                      className="pointer-events-none absolute bottom-2 end-2 z-30 overflow-hidden rounded-lg border border-line bg-surface/90 shadow-sm"
                      style={{ width: mapW, height: mapH }}
                    >
                      <svg width={mapW} height={mapH} aria-hidden>
                        {(data.groups ?? []).map((group) => (
                          <rect
                            key={group.id}
                            x={(group.x - minX) * scale}
                            y={(group.y - minY) * scale}
                            width={group.width * scale}
                            height={group.height * scale}
                            rx={3}
                            fill={`${group.color ?? CARD_COLORS[2]}22`}
                            stroke={`${group.color ?? CARD_COLORS[2]}66`}
                            strokeWidth={1}
                          />
                        ))}
                        {data.cards.map((card) => (
                          <rect
                            key={card.id}
                            x={(card.x - minX) * scale}
                            y={(card.y - minY) * scale}
                            width={Math.max(3, card.width * scale)}
                            height={Math.max(2, card.height * scale)}
                            rx={2}
                            fill={card.color ?? 'var(--primary)'}
                            opacity={selectedIds.includes(card.id) ? 1 : 0.55}
                          />
                        ))}
                        {surfaceRect ? (
                          <rect
                            x={(-viewport.x / viewport.zoom - minX) * scale}
                            y={(-viewport.y / viewport.zoom - minY) * scale}
                            width={(surfaceRect.width / viewport.zoom) * scale}
                            height={(surfaceRect.height / viewport.zoom) * scale}
                            fill="none"
                            stroke="var(--accent)"
                            strokeWidth={1.2}
                            rx={2}
                          />
                        ) : null}
                      </svg>
                    </div>
                  );
                })() : null}
              </div>

              <p className="mt-1.5 shrink-0 text-[12px] leading-5 text-muted">
                {t('canvasHint')} · {t('canvasDeleteHint')}
              </p>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

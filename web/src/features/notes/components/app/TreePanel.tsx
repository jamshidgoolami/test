'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CalendarDays,
  CheckSquare2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  LayoutTemplate,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Tag,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/features/notes/components/ui/Dropdown';
import { Button, inputClass, selectClass } from '@/features/notes/components/ui/Button';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { NoteIcon } from '@/features/notes/components/ui/NoteIcon';
import { ConfirmDialog } from '@/features/notes/components/ui/ConfirmDialog';
import { Modal } from '@/features/notes/components/ui/Modal';
import { NameDialog } from './NameDialog';
import { MoveDialog, type MoveTarget } from './MoveDialog';
import { ReminderBell, type AppDialogKind } from './TopBar';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useNoteActions } from '@/features/notes/hooks/use-note-actions';
import { useCanWriteNotes } from '@/features/notes/hooks/use-notes-permissions';
import { apiFetch, errorMessage, notesCsrfToken } from '@/features/notes/lib/api-client';
import { cn, folderPathNames, isDescendantFolder } from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { FolderDTO, NoteSearchResultDTO, NoteSummaryDTO } from '@/features/notes/lib/types';
import type { TranslationKey } from '@/features/notes/lib/i18n';


const SEARCH_MATCH_KEYS: Record<string, TranslationKey> = {
  title: 'searchMatchTitle',
  content: 'searchMatchContent',
  folder: 'searchMatchFolder',
  tag: 'searchMatchTag',
  property: 'searchMatchProperty',
  attachment: 'searchMatchAttachment',
};

interface DraggedItem {
  type: 'folder' | 'note';
  id: string;
}

interface DropTarget {
  key: string;
  position: 'before' | 'after' | 'inside';
}

type FolderDialogState =
  | { mode: 'new-root' }
  | { mode: 'new-sub'; folder: FolderDTO }
  | { mode: 'rename'; folder: FolderDTO };

interface DeleteTarget {
  type: 'folder' | 'note';
  id: string;
  name: string;
}

type FlatRow =
  | { kind: 'folder'; id: string; depth: number; folder: FolderDTO; hasChildren: boolean }
  | { kind: 'note'; id: string; depth: number; note: NoteSummaryDTO };

interface TreePanelProps {
  onOpenDialog: (dialog: AppDialogKind | null) => void;
}

export function TreePanel({ onOpenDialog }: TreePanelProps) {
  const { t, isRtl } = useI18n();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const refresh = useWorkspaceStore((state) => state.refresh);
  const trashCount = useWorkspaceStore((state) => state.snapshot?.trashCount ?? 0);
  const folders = snapshot?.folders ?? [];
  const notes = snapshot?.notes ?? [];
  const tags = snapshot?.tags ?? [];
  const { createNote } = useNoteActions();
  const canWrite = useCanWriteNotes();

  const treeVisible = useUiStore((state) => state.treeVisible);
  const mobilePanel = useUiStore((state) => state.mobilePanel);
  const treeWidth = useUiStore((state) => state.treeWidth);
  const selectedFolderId = useUiStore((state) => state.selectedFolderId);
  const collapsedFolders = useUiStore((state) => state.collapsedFolders);
  const activeNoteId = useUiStore((state) => state.activeNoteId);
  const selectFolder = useUiStore((state) => state.selectFolder);
  const toggleCollapsed = useUiStore((state) => state.toggleCollapsed);
  const setCollapsed = useUiStore((state) => state.setCollapsed);
  const openNote = useUiStore((state) => state.openNote);
  const treeSections = useUiStore((state) => state.treeSections);
  const toggleTreeSection = useUiStore((state) => state.toggleTreeSection);

  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [searchResults, setSearchResults] = useState<NoteSearchResultDTO[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [addingNote, setAddingNote] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDialog, setBulkDialog] = useState<'move' | 'tags' | 'property' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkFolderId, setBulkFolderId] = useState('');
  const [bulkTagMode, setBulkTagMode] = useState<'add' | 'remove'>('add');
  const [bulkTagIds, setBulkTagIds] = useState<string[]>([]);
  const [bulkDefinitionId, setBulkDefinitionId] = useState('');
  const [bulkPropValue, setBulkPropValue] = useState<string | boolean>('');

  const [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const [dragItem, setDragItem] = useState<DraggedItem | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRequestRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const searching = searchQuery.trim().length > 0 || tagFilter.length > 0;
  const definitions = snapshot?.propertyDefinitions ?? [];

  useEffect(() => {
    const valid = new Set(notes.map((note) => note.id));
    setSelectedIds((current) => current.filter((id) => valid.has(id)));
  }, [notes]);

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const noteIdsInFolder = useCallback(
    (folderId: string) => {
      const ids = new Set([folderId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const folder of folders) {
          if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
            ids.add(folder.id);
            changed = true;
          }
        }
      }
      return notes.filter((note) => ids.has(note.folderId)).map((note) => note.id);
    },
    [folders, notes],
  );

  const folderSelection = (folderId: string) => {
    const ids = noteIdsInFolder(folderId);
    if (ids.length === 0) return { all: false, some: false };
    const count = ids.filter((id) => selectedIds.includes(id)).length;
    return { all: count === ids.length, some: count > 0 };
  };

  const toggleFolderSelected = (folderId: string) => {
    const ids = noteIdsInFolder(folderId);
    if (ids.length === 0) return;
    setSelectedIds((current) => {
      const all = ids.every((id) => current.includes(id));
      if (all) return current.filter((id) => !ids.includes(id));
      return [...new Set([...current, ...ids])];
    });
  };

  useEffect(() => {
    const openSearch = () => {
      setSearchOpen(true);
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    };
    window.addEventListener('negar:open-search', openSearch);
    return () => window.removeEventListener('negar:open-search', openSearch);
  }, []);

  const runBulk = async (body: Record<string, unknown>, successMessage?: string) => {
    if (bulkBusy || selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      await apiFetch('/api/negar/bulk', { method: 'POST', body: { noteIds: selectedIds, action: body } });
      await refresh();
      toast.success(successMessage ?? t('bulkDone', { count: selectedIds.length }));
      setBulkDialog(null);
      setBulkDeleteOpen(false);
      setSelectedIds([]);
    } catch (error) {
      toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
    } finally {
      setBulkBusy(false);
    }
  };

  const exportSelected = async (format: 'md' | 'html') => {
    if (bulkBusy || selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const response = await fetch('/api/negar/export/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': notesCsrfToken() },
        body: JSON.stringify({ noteIds: selectedIds, format }),
      });
      if (!response.ok) throw new Error('export failed');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `negar-notes-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (error) {
      toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
    } finally {
      setBulkBusy(false);
    }
  };
  const notesFingerprint = notes.map((note) => `${note.id}:${note.title}:${note.updatedAt}`).join('|');

  // Reset the tag filter when the tag is deleted.
  useEffect(() => {
    if (tagFilter && !tags.some((tag) => tag.id === tagFilter)) setTagFilter('');
  }, [tagFilter, tags]);

  // Debounced server search with optional tag filter.
  useEffect(() => {
    if (!searching) {
      setSearchResults([]);
      setSearchError(null);
      setSearchLoading(false);
      return;
    }
    const requestId = ++searchRequestRef.current;
    setSearchLoading(true);
    setSearchError(null);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (tagFilter) params.set('tagId', tagFilter);
      apiFetch<{ notes: NoteSearchResultDTO[]; tookMs?: number }>(`/api/negar/search?${params.toString()}`)
        .then(({ notes: found }) => {
          if (requestId !== searchRequestRef.current) return;
          setSearchResults(found);
          setSearchLoading(false);
        })
        .catch(() => {
          if (requestId !== searchRequestRef.current) return;
          setSearchError(t('err.INTERNAL_ERROR'));
          setSearchLoading(false);
        });
    }, 180);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, tagFilter, notesFingerprint, searching]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, Array<{ kind: 'folder'; folder: FolderDTO } | { kind: 'note'; note: NoteSummaryDTO }>>();
    for (const folder of folders) {
      const list = map.get(folder.parentId) ?? [];
      list.push({ kind: 'folder', folder });
      map.set(folder.parentId, list);
    }
    for (const note of notes) {
      const list = map.get(note.folderId) ?? [];
      list.push({ kind: 'note', note });
      map.set(note.folderId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const orderA = a.kind === 'folder' ? a.folder.sortOrder : a.note.sortOrder;
        const orderB = b.kind === 'folder' ? b.folder.sortOrder : b.note.sortOrder;
        if (orderA !== orderB) return orderA - orderB;
        const createdA = a.kind === 'folder' ? a.folder.createdAt : a.note.createdAt;
        const createdB = b.kind === 'folder' ? b.folder.createdAt : b.note.createdAt;
        if (createdA !== createdB) return createdA.localeCompare(createdB);
        return a.kind.localeCompare(b.kind);
      });
    }
    return map;
  }, [folders, notes]);

  const flatRows = useMemo<FlatRow[]>(() => {
    const rows: FlatRow[] = [];
    const visit = (parentId: string | null, depth: number) => {
      for (const item of childrenByParent.get(parentId) ?? []) {
        if (item.kind === 'folder') {
          const children = childrenByParent.get(item.folder.id) ?? [];
          rows.push({
            kind: 'folder',
            id: item.folder.id,
            depth,
            folder: item.folder,
            hasChildren: children.length > 0,
          });
          if (!collapsedFolders[item.folder.id]) visit(item.folder.id, depth + 1);
        } else {
          rows.push({ kind: 'note', id: item.note.id, depth, note: item.note });
        }
      }
    };
    visit(null, 0);
    return rows;
  }, [childrenByParent, collapsedFolders]);

  const pinnedFolders = useMemo(() => folders.filter((folder) => folder.pinned), [folders]);
  const pinnedNotes = useMemo(() => notes.filter((note) => note.pinned), [notes]);
  const hasPinned = pinnedFolders.length > 0 || pinnedNotes.length > 0;

  /* ------------------------------ actions ------------------------------- */

  const handleCreateRootNote = async () => {
    if (addingNote || !canWrite) return;
    setAddingNote(true);
    try {
      const folderId = selectedFolderId && folders.some((folder) => folder.id === selectedFolderId)
        ? selectedFolderId
        : null;
      await createNote(folderId);
    } catch (error) {
      toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
    } finally {
      setAddingNote(false);
    }
  };

  const handleCreateInFolder = async (folderId: string) => {
    if (!canWrite) return;
    try {
      await createNote(folderId);
    } catch (error) {
      toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
    }
  };

  const handleFolderDialogSubmit = async (name: string) => {
    if (!folderDialog || !canWrite) return;
    if (folderDialog.mode === 'new-root') {
      await apiFetch('/api/negar/folders', { method: 'POST', body: { name, parentId: null } });
      await refresh();
      toast.success(t('folderCreatedToast'));
    } else if (folderDialog.mode === 'new-sub') {
      await apiFetch('/api/negar/folders', { method: 'POST', body: { name, parentId: folderDialog.folder.id } });
      setCollapsed(folderDialog.folder.id, false);
      await refresh();
      toast.success(t('folderCreatedToast'));
    } else {
      await apiFetch(`/api/negar/folders/${folderDialog.folder.id}`, { method: 'PATCH', body: { name } });
      await refresh();
      toast.success(t('folderUpdatedToast'));
    }
  };

  const handleToggleFolderPin = async (folder: FolderDTO) => {
    try {
      await apiFetch(`/api/negar/folders/${folder.id}`, {
        method: 'PATCH',
        body: { pinned: !folder.pinned },
      });
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
    }
  };

  const handleToggleNoteFlag = async (note: NoteSummaryDTO, flag: 'pinned' | 'favorite') => {
    try {
      await apiFetch(`/api/negar/notes/${note.id}/meta`, {
        method: 'PATCH',
        body: { [flag]: !note[flag] },
      });
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
    }
  };

  const handleDuplicateNote = async (note: NoteSummaryDTO) => {
    try {
      const { note: copy } = await apiFetch<{ note: { id: string } }>(`/api/negar/notes/${note.id}/duplicate`, {
        method: 'POST',
      });
      await refresh();
      openNote(copy.id, { newTab: true });
      useUiStore.getState().setMobilePanel('none');
      toast.success(t('noteDuplicatedToast'));
    } catch (error) {
      toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.type === 'folder') {
      await apiFetch(`/api/negar/folders/${deleteTarget.id}`, { method: 'DELETE' });
      const ui = useUiStore.getState();
      if (ui.selectedFolderId && isDescendantFolder(folders, deleteTarget.id, ui.selectedFolderId)) {
        selectFolder(null);
      }
    } else {
      await apiFetch(`/api/negar/notes/${deleteTarget.id}`, { method: 'DELETE' });
    }
    setDeleteTarget(null);
    await refresh();
    toast.success(t('deletedToast'));
  };

  const openPinnedFolder = (folderId: string) => {
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    const seen = new Set<string>();
    let current = byId.get(folderId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      setCollapsed(current.id, false);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    selectFolder(folderId);
  };

  const openFromPanel = (noteId: string, options?: { newTab?: boolean }) => {
    openNote(noteId, options);
    useUiStore.getState().setMobilePanel('none');
  };

  /* ----------------------------- drag & drop ----------------------------- */

  const clearDrag = () => {
    setDragItem(null);
    setDropTarget(null);
    setRootDropActive(false);
  };

  const performMove = useCallback(
    async (_drag: DraggedItem, body: Record<string, unknown>, expandFolderId?: string) => {
      clearDrag();
      try {
        await apiFetch('/api/negar/move', { method: 'POST', body });
        if (expandFolderId) setCollapsed(expandFolderId, false);
        await refresh();
        toast.success(t('movedToast'));
      } catch (error) {
        toast.error(errorMessage(error, snapshot?.settings.locale ?? 'fa'));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh, setCollapsed, snapshot?.settings.locale, t],
  );

  const handleDragStart = (event: React.DragEvent, item: DraggedItem) => {
    setDragItem(item);
    setDropTarget(null);
    setRootDropActive(false);
    try {
      event.dataTransfer.setData('application/x-negar-item', JSON.stringify(item));
      event.dataTransfer.effectAllowed = 'move';
    } catch {
      // Some browsers restrict custom data types; state still carries the drag item.
    }
  };

  const invalidTarget = (row: FlatRow, position: 'before' | 'after' | 'inside'): boolean => {
    if (!dragItem) return true;
    if (dragItem.type === row.kind && dragItem.id === row.id) return true;
    if (dragItem.type === 'folder') {
      if (row.kind === 'folder') {
        if (row.folder.id === dragItem.id) return true;
        if (isDescendantFolder(folders, dragItem.id, row.folder.id)) return true;
      } else if (row.note.folderId === dragItem.id || isDescendantFolder(folders, dragItem.id, row.note.folderId)) {
        return true;
      }
    } else if (position !== 'inside' && row.kind === 'folder' && row.folder.parentId === null) {
      // A note cannot become a sibling of a root folder.
      return true;
    }
    return false;
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>, row: FlatRow) => {
    if (!dragItem) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
    let position: 'before' | 'after' | 'inside';
    if (row.kind === 'folder') {
      position = ratio < 0.28 ? 'before' : ratio > 0.72 ? 'after' : 'inside';
    } else {
      position = ratio < 0.5 ? 'before' : 'after';
    }
    if (invalidTarget(row, position)) {
      setDropTarget((current) => (current ? null : current));
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setRootDropActive(false);
    const key = `${row.kind}:${row.id}`;
    setDropTarget((current) =>
      current && current.key === key && current.position === position ? current : { key, position },
    );
  };

  const handleRowDrop = (event: React.DragEvent<HTMLDivElement>, row: FlatRow) => {
    event.preventDefault();
    event.stopPropagation();
    const key = `${row.kind}:${row.id}`;
    if (!dragItem || !dropTarget || dropTarget.key !== key) {
      clearDrag();
      return;
    }
    const { position } = dropTarget;
    if (position === 'inside' && row.kind === 'folder') {
      void performMove(
        dragItem,
        { itemType: dragItem.type, itemId: dragItem.id, mode: 'inside', targetId: row.id },
        row.id,
      );
    } else if (position !== 'inside') {
      void performMove(dragItem, {
        itemType: dragItem.type,
        itemId: dragItem.id,
        mode: position,
        targetType: row.kind,
        targetId: row.id,
      });
    }
  };

  const handleRootDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!dragItem || dragItem.type !== 'folder') {
      clearDrag();
      return;
    }
    const draggedFolder = dragItem;
    clearDrag();
    void performMove(draggedFolder, {
      itemType: 'folder',
      itemId: draggedFolder.id,
      mode: 'root',
    });
  };

  const folderIconFor = (folder: FolderDTO, open: boolean) => {
    if (folder.systemKey === 'daily') return <CalendarDays className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />;
    if (folder.systemKey === 'inbox') return <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />;
    return open ? (
      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
    ) : (
      <Folder className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
    );
  };

  const folderDialogTitle = folderDialog
    ? folderDialog.mode === 'new-root'
      ? t('newFolderDialogTitle')
      : folderDialog.mode === 'new-sub'
        ? t('newSubfolderDialogTitle')
        : t('renameFolderDialogTitle')
    : '';

  return (
    <>
      {!treeVisible ? (
        <aside className="hidden w-9 shrink-0 flex-col items-center border-e border-line bg-surface py-2 lg:flex">
          <Tip label={t('toggleTree')}>
            <button
              type="button"
              onClick={() => useUiStore.getState().toggleTree()}
              aria-label={t('toggleTree')}
              className="icon-btn icon-btn-sm"
            >
              <PanelRight className="h-4 w-4 rtl:block ltr:hidden" aria-hidden />
              <PanelLeft className="hidden h-4 w-4 ltr:block" aria-hidden />
            </button>
          </Tip>
        </aside>
      ) : null}
      <aside
        aria-label={t('structure')}
        style={{ '--tree-width': `${treeWidth}px` } as CSSProperties}
        className={cn(
          'flex-col border-e border-line bg-surface',
          'fixed bottom-0 start-0 top-[52px] z-40 w-[86vw] max-w-[340px] shadow-2xl',
          'lg:static lg:z-auto lg:h-auto lg:w-[var(--tree-width)] lg:max-w-none lg:shrink-0 lg:shadow-none',
          treeVisible ? 'lg:flex' : 'lg:hidden',
          mobilePanel === 'tree' ? 'flex' : 'hidden',
        )}
      >
        {/* Header: compact icon row; search expands in place */}
        <div className="flex items-center gap-0.5 border-b border-line px-1.5 py-1.5">
          <Tip label={t('toggleTree')}>
            <button
              type="button"
              onClick={() => {
                const ui = useUiStore.getState();
                if (window.matchMedia('(min-width: 1024px)').matches) ui.toggleTree();
                else ui.setMobilePanel('none');
              }}
              aria-label={t('toggleTree')}
              className="icon-btn icon-btn-sm"
            >
              <PanelRight className="h-4 w-4 rtl:block ltr:hidden" aria-hidden />
              <PanelLeft className="hidden h-4 w-4 ltr:block" aria-hidden />
            </button>
          </Tip>
          {searchOpen ? (
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute start-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted" aria-hidden />
                <input
                  id="tree-search-input"
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={t('searchPlaceholder')}
                  aria-label={t('searchPlaceholder')}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setSearchOpen(false);
                      setSearchQuery('');
                      setTagFilter('');
                    }
                  }}
                  className={cn(inputClass, 'h-7 rounded-lg bg-surface-2/50 ps-7 pe-6 text-[12px]')}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label={t('clear')}
                    className="absolute end-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ink"
                  >
                    <X className="h-3 w-3" aria-hidden />
                  </button>
                ) : null}
              </div>
              <Tip label={t('close')}>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    setSearchQuery('');
                    setTagFilter('');
                  }}
                  aria-label={t('close')}
                  className="icon-btn icon-btn-sm"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </Tip>
            </div>
          ) : (
            <>
              <h2 className="ds-label min-w-0 flex-1 truncate px-1 text-[10.5px]">
                {t('structure')}
              </h2>
              <Tip label={t('search')}>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(true);
                    window.setTimeout(() => searchInputRef.current?.focus(), 40);
                  }}
                  aria-label={t('search')}
                  className="icon-btn icon-btn-sm"
                >
                  <Search className="h-4 w-4" aria-hidden />
                </button>
              </Tip>
              {canWrite ? (
                <>
                  <Tip label={t('bulkSelectMode')}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectMode((value) => !value);
                        setSelectedIds([]);
                        setBulkDialog(null);
                      }}
                      aria-label={t('bulkSelectMode')}
                      aria-pressed={selectMode}
                      className="icon-btn icon-btn-sm"
                    >
                      <CheckSquare2 className="h-4 w-4" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('newNote')}>
                    <button
                      type="button"
                      onClick={() => void handleCreateRootNote()}
                      disabled={addingNote}
                      aria-label={t('newNote')}
                      className="icon-btn icon-btn-sm icon-btn-accent"
                    >
                      <FilePlus2 className="h-4 w-4" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('newFolder')}>
                    <button
                      type="button"
                      onClick={() => setFolderDialog({ mode: 'new-root' })}
                      aria-label={t('newFolder')}
                      className="icon-btn icon-btn-sm"
                    >
                      <FolderPlus className="h-4 w-4" aria-hidden />
                    </button>
                  </Tip>
                </>
              ) : null}
            </>
          )}
        </div>

        {/* Tag filter lives inside the search section */}
        {searchOpen ? (
          <div
            className="scrollbar-thin flex items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5"
            role="group"
            aria-label={t('filterByTag')}
          >
            <button
              type="button"
              aria-pressed={!tagFilter}
              onClick={() => setTagFilter('')}
              className={cn(
                'shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium transition',
                !tagFilter
                  ? 'border-primary/40 bg-primary-soft text-primary-strong'
                  : 'border-line bg-surface text-muted hover:border-primary/30 hover:text-ink',
              )}
            >
              {t('allTags')}
            </button>
            {tags.map((tag) => {
              const active = tagFilter === tag.id;
              return (
                <button
                  key={tag.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTagFilter(active ? '' : tag.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition',
                    active
                      ? 'border-primary/40 bg-primary-soft text-primary-strong'
                      : 'border-line bg-surface text-muted hover:border-primary/30 hover:text-ink',
                  )}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tag.color }}
                    aria-hidden
                  />
                  {tag.name}
                </button>
              );
            })}
          </div>
        ) : null}

        {selectMode ? (
          <div className="border-b border-line bg-primary-soft/30 px-2 py-1.5">
            <div className="flex items-center gap-1">
              <span className="shrink-0 px-1 text-[11px] font-semibold text-primary-strong">
                {t('bulkSelectedCount', { count: selectedIds.length })}
              </span>
              {selectedIds.length > 0 ? (
                <div className="scrollbar-thin flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
                  <Tip label={t('bulkMove')}>
                    <button
                      type="button"
                      disabled={bulkBusy || notes.length === 0}
                      onClick={() => {
                        setBulkFolderId(selectedFolderId ?? '');
                        setBulkDialog('move');
                      }}
                      aria-label={t('bulkMove')}
                      className="icon-btn icon-btn-sm"
                    >
                      <FolderInput className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('bulkTags')}>
                    <button
                      type="button"
                      disabled={bulkBusy || tags.length === 0}
                      onClick={() => {
                        setBulkTagMode('add');
                        setBulkTagIds([]);
                        setBulkDialog('tags');
                      }}
                      aria-label={t('bulkTags')}
                      className="icon-btn icon-btn-sm"
                    >
                      <Tag className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('bulkProperty')}>
                    <button
                      type="button"
                      disabled={bulkBusy || definitions.length === 0}
                      onClick={() => {
                        setBulkDefinitionId(definitions[0]?.id ?? '');
                        setBulkPropValue('');
                        setBulkDialog('property');
                      }}
                      aria-label={t('bulkProperty')}
                      className="icon-btn icon-btn-sm"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('bulkExport')}>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => void exportSelected('md')}
                      aria-label={t('bulkExport')}
                      className="icon-btn icon-btn-sm"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('bulkExportHtml')}>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => void exportSelected('html')}
                      aria-label={t('bulkExportHtml')}
                      className="icon-btn icon-btn-sm"
                    >
                      <FileCode2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('bulkDelete')}>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => setBulkDeleteOpen(true)}
                      aria-label={t('bulkDelete')}
                      className="icon-btn icon-btn-sm text-danger hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tip>
                  <Tip label={t('bulkClear')}>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      aria-label={t('bulkClear')}
                      className="icon-btn icon-btn-sm"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tip>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Panel body */}
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
          {searching ? (
            <div>
              <div className="flex items-center justify-between px-1.5 pb-1.5">
                <h3 className="text-[12.5px] font-semibold text-muted">{t('searchResults')}</h3>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setTagFilter('');
                  }}
                  className="rounded px-1.5 py-0.5 text-[12.5px] font-medium text-primary hover:bg-primary-soft"
                >
                  {t('clear')}
                </button>
              </div>
              {searchLoading && searchResults.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-muted">{t('loading')}</p>
              ) : null}
              {!searchLoading && !searchError && searchResults.length === 0 ? (
                <p className="px-3 py-8 text-center text-xs leading-6 text-muted">{t('noSearchResults')}</p>
              ) : null}
              {searchError ? <p className="px-3 py-6 text-center text-xs text-danger">{searchError}</p> : null}
              <div className="space-y-0.5">
                {searchResults.map((result) => (
                  <button
                    key={result.id}
                    type="button"
                    onClick={() => {
                      const query = searchQuery.trim();
                      if (query) useUiStore.getState().setSearchTarget({ noteId: result.id, query });
                      openFromPanel(result.id);
                    }}
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-start transition-colors hover:bg-surface-2"
                  >
                    {result.dailyDate ? (
                      <CalendarDays className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    ) : (
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1">
                        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">
                          {result.title || t('untitled')}
                        </span>
                        {(result.tags ?? []).slice(0, 2).map((tag) => (
                          <span
                            key={tag.id}
                            className="max-w-[64px] shrink-0 truncate rounded-full border px-1.5 text-[10px] font-medium leading-4"
                            style={{ borderColor: `${tag.color}55`, backgroundColor: `${tag.color}14`, color: tag.color }}
                            title={tag.name}
                          >
                            {tag.name}
                          </span>
                        ))}
                      </span>
                      {result.snippet ? (
                        <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-5 text-muted">
                          {result.snippet}
                        </span>
                      ) : null}
                      {result.matches && result.matches.length > 0 ? (
                        <span className="mt-1 flex flex-wrap items-center gap-1">
                          {result.matches.map((match) => (
                            <span
                              key={match}
                              className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[11px] font-medium text-primary-strong"
                            >
                              {t(SEARCH_MATCH_KEYS[match] ?? 'searchMatchContent')}
                            </span>
                          ))}
                          {(result.matchedNames ?? []).map((name) => (
                            <span
                              key={`name-${name}`}
                              className="max-w-[120px] truncate rounded-full bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted"
                              title={name}
                            >
                              {name}
                            </span>
                          ))}
                        </span>
                      ) : null}
                      <span className="mt-0.5 block truncate text-[12px] text-muted/80">
                        {result.folderPath.join(' / ')}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Pinned section */}
              {hasPinned && !selectMode ? (
                <div className="ds-card-soft mb-1.5 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => toggleTreeSection('pinned')}
                    aria-expanded={treeSections.pinned}
                    className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-start transition hover:bg-surface"
                  >
                    <Pin className="h-3 w-3 text-primary" aria-hidden />
                    <h3 className="ds-label min-w-0 flex-1 text-[10.5px]">
                      {t('pinnedSection')}
                    </h3>
                    <ChevronDown
                      className={cn('h-3 w-3 text-muted transition-transform', !treeSections.pinned && '-rotate-90 rtl:rotate-90')}
                      aria-hidden
                    />
                  </button>
                  {treeSections.pinned ? (
                    <div className="scrollbar-thin max-h-36 space-y-px overflow-y-auto">
                      {pinnedFolders.map((folder) => (
                        <button
                          key={`pin-folder-${folder.id}`}
                          type="button"
                          onClick={() => openPinnedFolder(folder.id)}
                          className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-start text-[11.5px] font-medium text-ink transition-colors hover:bg-surface"
                        >
                          {folderIconFor(folder, true)}
                          <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                          <Pin className="h-3 w-3 shrink-0 text-primary/70" aria-hidden />
                        </button>
                      ))}
                      {pinnedNotes.map((note) => (
                        <button
                          key={`pin-note-${note.id}`}
                          type="button"
                          onClick={() => openFromPanel(note.id)}
                          className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-start text-[11.5px] font-medium text-ink transition-colors hover:bg-surface"
                        >
                          {note.dailyDate ? (
                            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                          ) : (
                            <FileText className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                          )}
                          <span className="min-w-0 flex-1 truncate">{note.title || t('untitled')}</span>
                          {note.favorite ? <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-500" aria-hidden /> : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Tree */}
              <div role="tree" aria-label={t('structure')} className="space-y-px">
                {flatRows.map((row) => {
                  const key = `${row.kind}:${row.id}`;
                  const drop = dropTarget?.key === key ? dropTarget.position : null;
                  const dragActive = dragItem?.type === row.kind && dragItem?.id === row.id;

                  if (row.kind === 'folder') {
                    const open = !collapsedFolders[row.folder.id];
                    const ChevronIcon = isRtl ? ChevronLeft : ChevronRight;
                    const selection = selectMode ? folderSelection(row.folder.id) : { all: false, some: false };
                    return (
                      <div
                        key={key}
                        role="treeitem"
                        aria-expanded={open}
                        aria-level={row.depth + 1}
                        draggable={canWrite}
                        onDragStart={(event) => { if (canWrite) handleDragStart(event, { type: 'folder', id: row.folder.id }); }}
                        onDragEnd={clearDrag}
                        onDragOver={(event) => handleDragOver(event, row)}
                        onDrop={(event) => handleRowDrop(event, row)}
                        className={cn(
                          'group relative flex items-center gap-0.5 rounded-md pe-0.5 transition-colors',
                          selectedFolderId === row.folder.id ? 'bg-surface-2 font-semibold' : 'hover:bg-surface-2/70',
                          dragActive && 'opacity-45',
                          drop === 'inside' && 'bg-primary-soft ring-2 ring-primary/40',
                        )}
                        style={{ paddingInlineStart: `${row.depth * 12 + 2}px` }}
                      >
                        {drop === 'before' ? (
                          <span className="pointer-events-none absolute inset-x-1 top-0 h-0.5 rounded-full bg-primary" aria-hidden />
                        ) : null}
                        {drop === 'after' ? (
                          <span className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-primary" aria-hidden />
                        ) : null}
                        {selectMode ? (
                          <input
                            type="checkbox"
                            data-no-drag
                            checked={selection.all}
                            ref={(element) => {
                              if (element) element.indeterminate = selection.some && !selection.all;
                            }}
                            onChange={() => toggleFolderSelected(row.folder.id)}
                            aria-label={row.folder.name}
                            className="ms-1 h-3 w-3 shrink-0 accent-[var(--color-primary,#0f766e)]"
                          />
                        ) : null}
                        <button
                          type="button"
                          onClick={() => toggleCollapsed(row.folder.id)}
                          aria-label={open ? t('collapseFolder') : t('expandFolder')}
                          aria-expanded={open}
                          className={cn(
                            'flex h-6 w-5 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-surface hover:text-ink',
                            !row.hasChildren && 'opacity-35',
                          )}
                        >
                          {open ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronIcon className="h-3 w-3" aria-hidden />}
                        </button>
                        <button
                          type="button"
                          data-no-drag
                          draggable={false}
                          onClick={() => {
                            if (selectMode) {
                              toggleFolderSelected(row.folder.id);
                              return;
                            }
                            selectFolder(row.folder.id);
                            // Selecting a folder keeps it open; the chevron button toggles collapse.
                            setCollapsed(row.folder.id, false);
                          }}
                          onDoubleClick={() => openPinnedFolder(row.folder.id)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 text-start text-[12px] font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
                        >
                          {folderIconFor(row.folder, open)}
                          <span className="min-w-0 flex-1 truncate">{row.folder.name}</span>
                          {row.folder.pinned ? <Pin className="h-3 w-3 shrink-0 text-primary/70" aria-hidden /> : null}
                        </button>
                        {canWrite ? <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              data-no-drag
                              draggable={false}
                              aria-label={`${t('more')}: ${row.folder.name}`}
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted opacity-60 transition hover:bg-surface hover:text-ink focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 group-hover:opacity-100 sm:opacity-0"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start">
                            <DropdownMenuItem icon={<FilePlus2 className="h-4 w-4" />} onSelect={() => void handleCreateInFolder(row.folder.id)}>
                              {t('folderNewNote')}
                            </DropdownMenuItem>
                            <DropdownMenuItem icon={<FolderPlus className="h-4 w-4" />} onSelect={() => setFolderDialog({ mode: 'new-sub', folder: row.folder })}>
                              {t('folderNewSubfolder')}
                            </DropdownMenuItem>
                            <DropdownMenuItem icon={<FolderInput className="h-4 w-4" />} onSelect={() => setFolderDialog({ mode: 'rename', folder: row.folder })}>
                              {t('folderRename')}
                            </DropdownMenuItem>
                            <DropdownMenuItem icon={<Pin className="h-4 w-4" />} onSelect={() => void handleToggleFolderPin(row.folder)}>
                              {row.folder.pinned ? t('folderUnpin') : t('folderPin')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              icon={<FolderInput className="h-4 w-4" />}
                              onSelect={() =>
                                setMoveTarget({
                                  type: 'folder',
                                  id: row.folder.id,
                                  name: row.folder.name,
                                  parentId: row.folder.parentId,
                                })
                              }
                            >
                              {t('folderMove')}
                            </DropdownMenuItem>
                            {!row.folder.systemKey ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  destructive
                                  icon={<Trash2 className="h-4 w-4" />}
                                  onSelect={() => setDeleteTarget({ type: 'folder', id: row.folder.id, name: row.folder.name })}
                                >
                                  {t('folderDelete')}
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu> : null}
                      </div>
                    );
                  }

                  // Note row
                  return (
                    <div
                      key={key}
                      role="treeitem"
                      aria-selected={activeNoteId === row.note.id}
                      aria-level={row.depth + 1}
                      draggable={canWrite}
                      onDragStart={(event) => { if (canWrite) handleDragStart(event, { type: 'note', id: row.note.id }); }}
                      onDragEnd={clearDrag}
                      onDragOver={(event) => handleDragOver(event, row)}
                      onDrop={(event) => handleRowDrop(event, row)}
                      className={cn(
                        'group relative flex items-center gap-0.5 rounded-md pe-0.5 transition-colors',
                        activeNoteId === row.note.id ? 'bg-primary-soft' : 'hover:bg-surface-2/70',
                        selectMode && selectedIds.includes(row.note.id) && 'bg-primary-soft/60',
                        dragActive && 'opacity-45',
                        drop === 'inside' && 'bg-primary-soft ring-2 ring-primary/40',
                      )}
                      style={{ paddingInlineStart: `${row.depth * 12 + 20}px` }}
                    >
                      {drop === 'before' ? (
                        <span className="pointer-events-none absolute inset-x-1 top-0 h-0.5 rounded-full bg-primary" aria-hidden />
                      ) : null}
                      {drop === 'after' ? (
                        <span className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-primary" aria-hidden />
                      ) : null}
                      {selectMode ? (
                        <input
                          type="checkbox"
                          data-no-drag
                          checked={selectedIds.includes(row.note.id)}
                          onChange={() => toggleSelected(row.note.id)}
                          aria-label={row.note.title || t('untitled')}
                          className="ms-1 h-3 w-3 shrink-0 accent-[var(--color-primary,#0f766e)]"
                        />
                      ) : null}
                      <button
                        type="button"
                        data-no-drag
                        draggable={false}
                        onClick={() => (selectMode ? toggleSelected(row.note.id) : openFromPanel(row.note.id))}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 text-start text-[12px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
                        title={row.note.title || t('untitled')}
                      >
                        {row.note.icon ? (
                          <NoteIcon icon={row.note.icon} size="xs" />
                        ) : row.note.dailyDate ? (
                          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                        ) : (
                          <FileText className={cn('h-3.5 w-3.5 shrink-0', activeNoteId === row.note.id ? 'text-primary' : 'text-muted')} aria-hidden />
                        )}
                        <span className={cn('min-w-0 flex-1 truncate', activeNoteId === row.note.id && 'font-semibold')}>
                          {row.note.title || t('untitled')}
                        </span>
                        {(row.note.tags ?? []).slice(0, 2).map((tag) => (
                          <span
                            key={tag.id}
                            className="hidden max-w-[68px] shrink-0 items-center gap-1 truncate rounded-full border px-1.5 text-[10px] font-medium leading-4 sm:inline-flex"
                            style={{ borderColor: `${tag.color}55`, backgroundColor: `${tag.color}14`, color: tag.color }}
                            title={tag.name}
                          >
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden />
                            <span className="truncate">{tag.name}</span>
                          </span>
                        ))}
                        {row.note.favorite ? (
                          <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-500" aria-hidden />
                        ) : null}
                        {row.note.pinned ? <Pin className="h-3 w-3 shrink-0 text-primary/70" aria-hidden /> : null}
                      </button>
                      {canWrite ? <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            data-no-drag
                            draggable={false}
                            aria-label={`${t('more')}: ${row.note.title}`}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted opacity-60 transition hover:bg-surface hover:text-ink focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 group-hover:opacity-100 sm:opacity-0"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          <DropdownMenuItem icon={<FilePlus2 className="h-4 w-4" />} onSelect={() => openFromPanel(row.note.id, { newTab: true })}>
                            {t('noteOpenNewTab')}
                          </DropdownMenuItem>
                          <DropdownMenuItem icon={<Pin className="h-4 w-4" />} onSelect={() => void handleToggleNoteFlag(row.note, 'pinned')}>
                            {row.note.pinned ? t('noteUnpin') : t('notePin')}
                          </DropdownMenuItem>
                          <DropdownMenuItem icon={<Star className="h-4 w-4" />} onSelect={() => void handleToggleNoteFlag(row.note, 'favorite')}>
                            {row.note.favorite ? t('noteFavoriteRemove') : t('noteFavoriteAdd')}
                          </DropdownMenuItem>
                          <DropdownMenuItem icon={<Copy className="h-4 w-4" />} onSelect={() => void handleDuplicateNote(row.note)}>
                            {t('noteDuplicate')}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            icon={<FolderInput className="h-4 w-4" />}
                            onSelect={() =>
                              setMoveTarget({
                                type: 'note',
                                id: row.note.id,
                                name: row.note.title,
                                parentId: row.note.folderId,
                              })
                            }
                          >
                            {t('noteMove')}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            destructive
                            icon={<Trash2 className="h-4 w-4" />}
                            onSelect={() =>
                              setDeleteTarget({ type: 'note', id: row.note.id, name: row.note.title || t('untitled') })
                            }
                          >
                            {t('noteDelete')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu> : null}
                    </div>
                  );
                })}
              </div>

              {/* Empty workspace call to action */}
              {notes.length === 0 && folders.length <= 2 ? (
                <div className="mx-1 mt-4 rounded-2xl border border-dashed border-line bg-surface-2/40 px-4 py-6 text-center">
                  <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary">
                    <FilePlus2 className="h-5 w-5" aria-hidden />
                  </span>
                  <p className="mt-2.5 text-[13px] font-semibold text-ink">{t('emptyTreeTitle')}</p>
                  <p className="mt-1 text-[12.5px] leading-5 text-muted">{t('emptyTreeHint')}</p>
                  {canWrite ? (
                    <Button
                      variant="primary"
                      size="sm"
                      className="mt-3"
                      onClick={() => void handleCreateRootNote()}
                      loading={addingNote}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                      {t('newNote')}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {/* Root drop zone for folders */}
              {dragItem?.type === 'folder' ? (
                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    setDropTarget(null);
                    setRootDropActive(true);
                  }}
                  onDragLeave={() => setRootDropActive(false)}
                  onDrop={handleRootDrop}
                  className={cn(
                    'mt-3 flex items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-3 text-center text-[12.5px] font-medium transition',
                    rootDropActive
                      ? 'border-primary bg-primary-soft text-primary-strong'
                      : 'border-line bg-surface-2/40 text-muted',
                  )}
                >
                  <GripVertical className="h-3.5 w-3.5" aria-hidden />
                  {t('dropToRoot')}
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-1 border-t border-line px-1.5 py-1">
          <ReminderBell />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={t('moreMenu')} className="icon-btn icon-btn-sm">
                <MoreHorizontal className="h-4 w-4" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              {canWrite ? (
                <>
                  <DropdownMenuItem icon={<LayoutTemplate className="h-4 w-4" />} onSelect={() => onOpenDialog('templates')}>
                    {t('templates')}
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={<CalendarDays className="h-4 w-4" />} onSelect={() => onOpenDialog('daily')}>
                    {t('dailyNotes')}
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={<Tags className="h-4 w-4" />} onSelect={() => onOpenDialog('tags')}>
                    {t('tagsManager')}
                  </DropdownMenuItem>
                </>
              ) : null}
              <DropdownMenuItem icon={<Trash2 className="h-4 w-4" />} onSelect={() => onOpenDialog('trash')}>
                {t('trash')}
                {trashCount > 0 ? (
                  <span className="ms-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-surface-2 px-1 text-[10px] font-semibold text-muted">
                    {trashCount}
                  </span>
                ) : null}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>

      {/* Dialogs */}
      <NameDialog
        open={folderDialog !== null}
        onOpenChange={(open) => {
          if (!open) setFolderDialog(null);
        }}
        title={folderDialogTitle}
        initialValue={folderDialog?.mode === 'rename' ? folderDialog.folder.name : ''}
        placeholder={t('folderNamePlaceholder')}
        submitLabel={folderDialog?.mode === 'rename' ? t('rename') : t('create')}
        headerIcon={folderDialog?.mode === 'rename' ? <FolderInput className="h-4.5 w-4.5" aria-hidden /> : <FolderPlus className="h-4.5 w-4.5" aria-hidden />}
        onSubmit={handleFolderDialogSubmit}
      />

      <MoveDialog target={moveTarget} onOpenChange={(open) => { if (!open) setMoveTarget(null); }} />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget?.type === 'folder' ? t('deleteFolderTitle') : t('deleteNoteTitle')}
        description={
          deleteTarget?.type === 'folder'
            ? t('deleteFolderBody', { name: deleteTarget.name })
            : t('deleteNoteBody', { name: deleteTarget?.name ?? '' })
        }
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        onConfirm={handleDeleteConfirm}
      />

      <Modal
        open={bulkDialog === 'move'}
        onOpenChange={(open) => {
          if (!open) setBulkDialog(null);
        }}
        title={t('bulkMoveTitle')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setBulkDialog(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={bulkBusy}
              disabled={!bulkFolderId}
              onClick={() => void runBulk({ type: 'move', folderId: bulkFolderId })}
            >
              {t('move')}
            </Button>
          </>
        }
      >
        {folders.length === 0 ? (
          <p className="text-xs text-muted">{t('bulkNoFolder')}</p>
        ) : (
          <select value={bulkFolderId} onChange={(event) => setBulkFolderId(event.target.value)} className={selectClass}>
            <option value="">{t('bulkMove')}…</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        )}
      </Modal>

      <Modal
        open={bulkDialog === 'tags'}
        onOpenChange={(open) => {
          if (!open) setBulkDialog(null);
        }}
        title={t('bulkTagsTitle')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setBulkDialog(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={bulkBusy}
              disabled={bulkTagIds.length === 0}
              onClick={() => void runBulk({ type: bulkTagMode === 'add' ? 'addTags' : 'removeTags', tagIds: bulkTagIds })}
            >
              {t('apply')}
            </Button>
          </>
        }
      >
        {tags.length === 0 ? (
          <p className="text-xs text-muted">{t('bulkNoTag')}</p>
        ) : (
          <div className="space-y-3">
            <div className="flex gap-3 text-xs">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="radio" checked={bulkTagMode === 'add'} onChange={() => setBulkTagMode('add')} />
                {t('bulkTagsModeAdd')}
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="radio" checked={bulkTagMode === 'remove'} onChange={() => setBulkTagMode('remove')} />
                {t('bulkTagsModeRemove')}
              </label>
            </div>
            <div className="scrollbar-thin flex max-h-60 flex-wrap gap-1.5 overflow-y-auto">
              {tags.map((tag) => {
                const checked = bulkTagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => setBulkTagIds((current) => (checked ? current.filter((id) => id !== tag.id) : [...current, tag.id]))}
                    className={cn(
                      'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] font-medium transition',
                      checked ? 'border-primary bg-primary-soft text-primary-strong' : 'border-line bg-surface text-ink hover:bg-surface-2',
                    )}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tag.color }} />
                    {tag.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={bulkDialog === 'property'}
        onOpenChange={(open) => {
          if (!open) setBulkDialog(null);
        }}
        title={t('bulkPropertyTitle')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setBulkDialog(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={bulkBusy}
              disabled={!bulkDefinitionId}
              onClick={() => {
                const def = definitions.find((item) => item.id === bulkDefinitionId);
                if (!def) return;
                let value: unknown = bulkPropValue;
                if (def.type === 'checkbox') value = Boolean(bulkPropValue);
                else if (def.type === 'number') value = bulkPropValue === '' ? null : Number(bulkPropValue);
                else if (def.type === 'multiselect') {
                  value = String(bulkPropValue)
                    .split(',')
                    .map((part) => part.trim())
                    .filter(Boolean);
                } else if (def.type === 'date' && bulkPropValue === '') value = null;
                void runBulk({ type: 'setProperty', definitionId: bulkDefinitionId, value });
              }}
            >
              {t('apply')}
            </Button>
          </>
        }
      >
        {definitions.length === 0 ? (
          <p className="text-xs text-muted">{t('bulkNoProperty')}</p>
        ) : (
          <div className="space-y-3">
            <label className="block text-[12.5px] font-medium text-muted">
              {t('bulkProperty')}
              <select
                value={bulkDefinitionId}
                onChange={(event) => {
                  setBulkDefinitionId(event.target.value);
                  setBulkPropValue('');
                }}
                className={cn(selectClass, 'mt-1')}
              >
                {definitions.map((def) => (
                  <option key={def.id} value={def.id}>
                    {def.name}
                  </option>
                ))}
              </select>
            </label>
            {(() => {
              const def = definitions.find((item) => item.id === bulkDefinitionId);
              if (!def) return null;
              if (def.type === 'checkbox') {
                return (
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
                    <input
                      type="checkbox"
                      checked={Boolean(bulkPropValue)}
                      onChange={(event) => setBulkPropValue(event.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--color-primary,#0f766e)]"
                    />
                    {t('bulkValueLabel')}
                  </label>
                );
              }
              if (def.type === 'select') {
                return (
                  <label className="block text-[12.5px] font-medium text-muted">
                    {t('bulkValueLabel')}
                    <select value={String(bulkPropValue)} onChange={(event) => setBulkPropValue(event.target.value)} className={cn(selectClass, 'mt-1')}>
                      <option value="">{t('baseSelect')}</option>
                      {def.options.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              return (
                <label className="block text-[12.5px] font-medium text-muted">
                  {t('bulkValueLabel')}
                  <input
                    type={def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : 'text'}
                    value={String(bulkPropValue)}
                    onChange={(event) => setBulkPropValue(event.target.value)}
                    placeholder={def.type === 'multiselect' ? def.options.join('، ') : undefined}
                    className={cn(inputClass, 'mt-1')}
                  />
                </label>
              );
            })()}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={t('bulkDeleteTitle')}
        description={t('bulkDeleteBody', { count: selectedIds.length })}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        onConfirm={() => runBulk({ type: 'delete' }, t('bulkDone', { count: selectedIds.length }))}
      />
    </>
  );
}

export const folderPathHelpers = { folderPathNames, localeUnused: null };

'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  AlertCircle,
  AlertTriangle,
  AlignCenter,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock3,
  FileCode2,
  Focus,
  List,
  Loader2,
  PencilLine,
  Pin,
  RefreshCw,
  RotateCcw,
  Save,
  Star,
  X,
} from 'lucide-react';
import { Button } from '@/features/notes/components/ui/Button';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { NoteIcon } from '@/features/notes/components/ui/NoteIcon';
import { NoteEditor } from '@/features/notes/components/editor/NoteEditor';
import { TableToolbar } from '@/features/notes/components/editor/TableToolbar';
import { Toolbar, type EditorDialogKind } from '@/features/notes/components/editor/Toolbar';
import { ImageDialog, InternalLinkDialog, LinkDialog } from '@/features/notes/components/editor/EditorDialogs';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useCanWriteNotes } from '@/features/notes/hooks/use-notes-permissions';
import { ApiError, apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { formatDateOnly } from '@/features/notes/lib/calendar';
import { editorHtmlToMarkdown, markdownToHtml } from '@/features/notes/lib/markdown/client';
import {
  cn,
  folderPathNames,
  readLocalDraft,
  removeLocalDraft,
  writeLocalDraft,
  type LocalDraft,
} from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import { useNoteCacheStore } from '@/features/notes/stores/note-cache-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type {
  AttachmentDTO,
  EditorMode,
  NoteDetailDTO,
  TiptapDoc,
} from '@/features/notes/lib/types';

type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error' | 'conflict';

function countWords(text: string): number {
  const trimmed = text.replace(/```[\s\S]*?```/g, ' ').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function statsFor(text: string): { words: number; minutes: number } {
  const words = countWords(text);
  return { words, minutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 200)) };
}

/** Table tools live on their own full-width row so they never squeeze the main toolbar. */
function TableToolsRow({ editor }: { editor: Editor | null }) {
  const [, force] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    if (!editor) return;
    const handler = () => force();
    editor.on('transaction', handler);
    editor.on('selectionUpdate', handler);
    return () => {
      editor.off('transaction', handler);
      editor.off('selectionUpdate', handler);
    };
  }, [editor]);
  if (!editor || !editor.isActive('table')) return null;
  return (
    <div className="no-print shrink-0 px-2 pt-1.5 sm:px-3">
      <TableToolbar editor={editor} />
    </div>
  );
}

interface SaveOptions {
  force?: boolean;
  keepalive?: boolean;
  silent?: boolean;
}

interface NotePaneProps {
  noteId: string;
  active: boolean;
}

export function NotePane({ noteId, active }: NotePaneProps) {
  const { t, locale, calendar } = useI18n();
  const canWrite = useCanWriteNotes();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const folders = snapshot?.folders ?? [];
  const reloadTick = useNoteCacheStore((state) => state.reloadTicks[noteId] ?? 0);
  const openNote = useUiStore((state) => state.openNote);
  const focusMode = useUiStore((state) => state.focusMode);
  const toggleFocusMode = useUiStore((state) => state.toggleFocusMode);
  const typewriterMode = useUiStore((state) => state.typewriterMode);
  const toggleTypewriter = useUiStore((state) => state.toggleTypewriter);
  const searchTarget = useUiStore((state) => state.searchTarget);

  const settings = useWorkspaceStore((state) => state.snapshot?.settings ?? null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const tRef = useRef(t);
  const localeRef = useRef(locale);
  tRef.current = t;
  localeRef.current = locale;

  const [note, setNote] = useState<NoteDetailDTO | null>(null);
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<EditorMode>('edit');
  const viewMode: EditorMode = canWrite ? mode : 'read';
  const [sourceMarkdown, setSourceMarkdown] = useState('');
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [, setConflictNote] = useState<NoteDetailDTO | null>(null);
  const [draftBanner, setDraftBanner] = useState<LocalDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<EditorDialogKind | null>(null);
  const [editorInstance, setEditorInstance] = useState<Editor | null>(null);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocItems, setTocItems] = useState<Array<{ level: number; text: string; pos: number }>>([]);
  const [stats, setStats] = useState({ words: 0, minutes: 0 });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<HTMLTextAreaElement | null>(null);

  const editorRef = useRef<Editor | null>(null);
  const noteRef = useRef<NoteDetailDTO | null>(null);
  const titleRef = useRef('');
  const modeRef = useRef<EditorMode>('edit');
  const sourceMarkdownRef = useRef('');
  const sourceEditedRef = useRef(false);
  const baseVersionRef = useRef(0);
  const dirtyRef = useRef(false);
  const editSeqRef = useRef(0);
  const savingRef = useRef(false);
  const statusRef = useRef<SaveStatus>('saved');
  const conflictNoteRef = useRef<NoteDetailDTO | null>(null);
  const recoveredDraftRef = useRef<LocalDraft | null>(null);
  const timerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const pendingSaveRef = useRef<{ saveType: 'manual' | 'autosave'; options?: SaveOptions } | null>(null);
  const saveNowRef = useRef<(saveType: 'manual' | 'autosave', options?: SaveOptions) => Promise<void>>(
    async () => {},
  );
  const persistDraftRef = useRef<() => void>(() => {});
  const lastTickRef = useRef(reloadTick);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const updateStatus = useCallback((next: SaveStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const applyServerNote = useCallback(
    (incoming: NoteDetailDTO) => {
      clearTimer();
      noteRef.current = incoming;
      baseVersionRef.current = incoming.version;
      retryCountRef.current = 0;
      titleRef.current = incoming.title;
      setTitle(incoming.title);
      setNote(incoming);
      setConflictNote(null);
      conflictNoteRef.current = null;
      setSaveError(null);
      setDraftBanner(null);
      recoveredDraftRef.current = null;
      dirtyRef.current = false;
      sourceMarkdownRef.current = incoming.contentMarkdown;
      setSourceMarkdown(incoming.contentMarkdown);
      setStats(statsFor(incoming.contentMarkdown));
      sourceEditedRef.current = false;
      const defaultMode: EditorMode = settingsRef.current?.editorModeDefault ?? 'edit';
      modeRef.current = defaultMode;
      setMode(defaultMode);
      const editor = editorRef.current;
      if (editor) {
        editor.commands.setContent((incoming.contentJson || incoming.contentHtml || '') as TiptapDoc, false);
      }
      updateStatus('saved');
      useNoteCacheStore.getState().setDetail(incoming);
      useWorkspaceStore.getState().updateNoteSummary(noteId, {
        title: incoming.title,
        version: incoming.version,
        updatedAt: incoming.updatedAt,
        pinned: incoming.pinned,
        favorite: incoming.favorite,
        icon: incoming.icon ?? null,
        coverUrl: incoming.coverUrl ?? null,
        remindAt: incoming.remindAt ?? null,
        dailyDate: incoming.dailyDate,
        folderId: incoming.folderId,
      });
    },
    [clearTimer, noteId, updateStatus],
  );

  const persistDraft = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    try {
      let contentJson: Record<string, unknown>;
      let contentHtml: string;
      let markdownDraft: string | null = null;
      if (modeRef.current === 'source') {
        markdownDraft = sourceMarkdownRef.current;
        const html = markdownToHtml(markdownDraft);
        editor.commands.setContent(html, false);
      }
      contentJson = editor.getJSON() as Record<string, unknown>;
      contentHtml = editor.getHTML();
      writeLocalDraft({
        noteId,
        title: titleRef.current,
        contentJson,
        contentHtml,
        markdownDraft,
        mode: modeRef.current,
        baseVersion: baseVersionRef.current,
        savedAt: new Date().toISOString(),
      });
    } catch {
      // Draft persistence is best-effort; the in-memory editor still holds the changes.
    }
  }, [noteId]);
  persistDraftRef.current = persistDraft;

  const scheduleAutosave = useCallback(() => {
    clearTimer();
    if (!dirtyRef.current || statusRef.current === 'conflict') return;
    const current = settingsRef.current;
    // Autosave can be disabled in settings; changes then stay dirty until a manual save
    // (Ctrl/⌘+S or the Save button) or the local draft fallback on tab close.
    if (current && !current.autosaveEnabled) return;
    const delay = current?.autosaveDelay ?? 900;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveNowRef.current('autosave');
    }, delay);
  }, [clearTimer]);

  const saveNow = useCallback(
    async (saveType: 'manual' | 'autosave', options?: SaveOptions) => {
      if (statusRef.current === 'conflict' && !options?.force) return;
      if (savingRef.current) {
        pendingSaveRef.current = { saveType, options };
        return;
      }
      const editor = editorRef.current;
      if (!editor || !noteRef.current) {
        if (dirtyRef.current) persistDraft();
        return;
      }
      clearTimer();
      let contentJson: Record<string, unknown>;
      let contentHtml: string;
      try {
        if (modeRef.current === 'source') {
          const html = markdownToHtml(sourceMarkdownRef.current);
          editor.commands.setContent(html, false);
        }
        contentJson = editor.getJSON() as Record<string, unknown>;
        contentHtml = editor.getHTML();
      } catch {
        setSaveError(tRef.current('saveErrorToast'));
        updateStatus('error');
        persistDraft();
        return;
      }

      const seqAtStart = editSeqRef.current;
      savingRef.current = true;
      updateStatus('saving');
      setSaveError(null);

      try {
        const { note: saved } = await apiFetch<{ note: NoteDetailDTO }>(`/api/negar/notes/${noteId}`, {
          method: 'PATCH',
          keepalive: options?.keepalive,
          body: {
            title: titleRef.current,
            contentJson,
            contentHtml,
            baseVersion: baseVersionRef.current,
            force: options?.force ?? false,
            saveType,
          },
        });

        noteRef.current = saved;
        baseVersionRef.current = saved.version;
        useNoteCacheStore.getState().setDetail(saved);
        useWorkspaceStore.getState().updateNoteSummary(noteId, {
          title: saved.title,
          version: saved.version,
          updatedAt: saved.updatedAt,
          pinned: saved.pinned,
          favorite: saved.favorite,
          dailyDate: saved.dailyDate,
          folderId: saved.folderId,
        });

        if (options?.force) {
          conflictNoteRef.current = null;
          setConflictNote(null);
        }
        // The editor document is already in sync with the source Markdown after this save.
        if (modeRef.current === 'source') sourceEditedRef.current = false;

        retryCountRef.current = 0;
        if (seqAtStart === editSeqRef.current) {
          dirtyRef.current = false;
          if (titleRef.current !== saved.title) {
            titleRef.current = saved.title;
            setTitle(saved.title);
          }
          updateStatus('saved');
          removeLocalDraft(noteId);
          if (recoveredDraftRef.current) {
            recoveredDraftRef.current = null;
            setDraftBanner(null);
          }
          if (saveType === 'manual' && !options?.silent) {
            toast.success(tRef.current('savedToast'));
          }
        } else {
          updateStatus('unsaved');
          scheduleAutosave();
        }
      } catch (error) {
        if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
          const details = error.details as { note?: NoteDetailDTO } | undefined;
          const latest = details?.note ?? null;
          conflictNoteRef.current = latest;
          setConflictNote(latest);
          updateStatus('conflict');
          clearTimer();
          persistDraft();
          return;
        }
        persistDraft();
        setSaveError(errorMessage(error, localeRef.current));
        updateStatus('error');
        if (saveType === 'manual' || !options?.silent) {
          toast.error(errorMessage(error, localeRef.current));
        }
        // Retry transient failures automatically with a backoff (3s, 6s, 12s, 24s, 30s).
        // After 6 attempts the error banner stays and the user can retry manually.
        if (dirtyRef.current && retryCountRef.current < 6) {
          const delay = Math.min(30_000, 3_000 * 2 ** retryCountRef.current);
          retryCountRef.current += 1;
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            if (dirtyRef.current && statusRef.current !== 'conflict' && !savingRef.current) {
              void saveNowRef.current('autosave', { silent: true });
            }
          }, delay);
        }
      } finally {
        savingRef.current = false;
        const pending = pendingSaveRef.current;
        pendingSaveRef.current = null;
        if (pending && statusRef.current !== 'conflict') {
          void saveNowRef.current(pending.saveType, pending.options);
        }
      }
    },
    [clearTimer, noteId, persistDraft, scheduleAutosave, updateStatus],
  );
  saveNowRef.current = saveNow;

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    editSeqRef.current += 1;
    if (statusRef.current === 'conflict') return;
    updateStatus('unsaved');
    scheduleAutosave();
  }, [scheduleAutosave, updateStatus]);

  const loadNote = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { note: incoming } = await apiFetch<{ note: NoteDetailDTO }>(`/api/negar/notes/${noteId}`);
      const draft = readLocalDraft(noteId);
      if (draft) {
        clearTimer();
        recoveredDraftRef.current = draft;
        setDraftBanner(draft);
        noteRef.current = incoming;
        baseVersionRef.current = draft.baseVersion;
        titleRef.current = draft.title;
        setTitle(draft.title);
        const draftDoc = draft.contentJson as unknown as TiptapDoc;
        const merged: NoteDetailDTO = {
          ...incoming,
          title: draft.title,
          contentHtml: draft.contentHtml,
          contentJson: draftDoc,
          contentMarkdown: draft.markdownDraft ?? incoming.contentMarkdown,
        };
        dirtyRef.current = true;
        editSeqRef.current += 1;
        sourceMarkdownRef.current = draft.markdownDraft ?? incoming.contentMarkdown;
        setSourceMarkdown(sourceMarkdownRef.current);
        sourceEditedRef.current = false;
        const draftMode: EditorMode = draft.mode === 'source' ? 'source' : 'edit';
        modeRef.current = draftMode;
        setMode(draftMode);
        setNote(merged);
        useNoteCacheStore.getState().setDetail(incoming);
        useWorkspaceStore.getState().updateNoteSummary(noteId, {
          title: incoming.title,
          version: incoming.version,
          updatedAt: incoming.updatedAt,
        });
        updateStatus('unsaved');
        setLoading(false);
        scheduleAutosave();
        return;
      }
      applyServerNote(incoming);
      setLoading(false);
    } catch (error) {
      setLoadError(errorMessage(error, localeRef.current));
      setLoading(false);
    }
  }, [applyServerNote, clearTimer, noteId, scheduleAutosave, updateStatus]);

  useEffect(() => {
    void loadNote();
  }, [loadNote]);

  // Refresh open notes when another note is renamed, trashed, restored or purged so
  // internal-link labels and missing flags stay current. Skip unsaved local edits.
  const linkContextKey = `${snapshot?.trashCount ?? 0}|${(snapshot?.notes ?? [])
    .map((item) => `${item.id}:${item.title}`)
    .join(',')}`;
  const linkContextRef = useRef<string | null>(null);
  useEffect(() => {
    if (linkContextRef.current === linkContextKey) return;
    linkContextRef.current = linkContextKey;
    // The note itself may have just been trashed; skip the refresh and let the tab prune remove it.
    if (!(snapshot?.notes ?? []).some((item) => item.id === noteId)) return;
    if (loading || !noteRef.current) return;
    if (dirtyRef.current || savingRef.current || statusRef.current !== 'saved') return;
    void loadNote();
  }, [linkContextKey, loading, loadNote]);

  // External reload request (e.g. restoring a version from the info panel).
  useEffect(() => {
    if (reloadTick !== lastTickRef.current) {
      lastTickRef.current = reloadTick;
      // Never discard unsaved edits or a recovered draft. Keep them locally; the next
      // save gets VERSION_CONFLICT and the user can choose which version to keep.
      if (
        dirtyRef.current ||
        savingRef.current ||
        statusRef.current === 'unsaved' ||
        statusRef.current === 'saving' ||
        statusRef.current === 'conflict'
      ) {
        persistDraft();
        return;
      }
      removeLocalDraft(noteId);
      void loadNote();
    }
  }, [reloadTick, loadNote, noteId, persistDraft]);

  // Warn before closing the page with unsaved changes.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Retry automatically when the connection returns.
  useEffect(() => {
    const onOnline = () => {
      if (dirtyRef.current && statusRef.current !== 'conflict' && !savingRef.current) {
        void saveNowRef.current('autosave');
      }
    };
    const onOffline = () => {
      if (dirtyRef.current) {
        setSaveError(tRef.current('offlineWarning'));
        updateStatus('error');
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [updateStatus]);

  // Manual save shortcut for the active pane.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!dirtyRef.current && (statusRef.current === 'saved' || statusRef.current === 'conflict')) {
          if (statusRef.current === 'saved') toast.info(tRef.current('savedToast'));
          return;
        }
        void saveNowRef.current('manual');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  // Flush pending changes when the tab closes (keepalive request + local draft fallback).
  useEffect(() => {
    return () => {
      clearTimer();
      if (dirtyRef.current) {
        persistDraftRef.current();
        if (editorRef.current) {
          void saveNowRef.current('autosave', { keepalive: true, silent: true });
        }
      }
    };
  }, [clearTimer]);

  const handleEditor = useCallback((editor: Editor | null) => {
    editorRef.current = editor;
    setEditorInstance(editor);
  }, []);

  const collectToc = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return [];
    const items: Array<{ level: number; text: string; pos: number }> = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        const text = node.textContent.trim();
        if (text) items.push({ level: Number(node.attrs.level ?? 1), text, pos });
      }
    });
    return items;
  }, []);

  useEffect(() => {
    if (!tocOpen || !editorInstance) return;
    setTocItems(collectToc());
    const refresh = () => setTocItems(collectToc());
    editorInstance.on('update', refresh);
    return () => {
      editorInstance.off('update', refresh);
    };
  }, [tocOpen, editorInstance, collectToc]);

  // Typewriter mode keeps the caret near the vertical centre while typing.
  useEffect(() => {
    if (!typewriterMode || !active || !editorInstance) return;
    const onSelection = () => {
      const container = scrollRef.current;
      if (!container) return;
      try {
        const { from } = editorInstance.state.selection;
        const coords = editorInstance.view.coordsAtPos(from);
        const rect = container.getBoundingClientRect();
        const delta = coords.top - (rect.top + rect.height / 2);
        if (Math.abs(delta) > 40) container.scrollBy({ top: delta, behavior: 'smooth' });
      } catch {
        // Ignore positions while the document is changing.
      }
    };
    editorInstance.on('selectionUpdate', onSelection);
    return () => {
      editorInstance.off('selectionUpdate', onSelection);
    };
  }, [typewriterMode, active, editorInstance]);

  const goToHeading = (pos: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    try {
      const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
      dom?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      // Ignore outdated positions while the document is changing.
    }
  };

  const handleTitleChange = (value: string) => {
    titleRef.current = value;
    setTitle(value);
    markDirty();
  };

  const handleSourceChange = (value: string) => {
    sourceMarkdownRef.current = value;
    setSourceMarkdown(value);
    setStats(statsFor(value));
    sourceEditedRef.current = true;
    markDirty();
  };

  const handleModeChange = (next: EditorMode) => {
    if (next === modeRef.current) return;
    const editor = editorRef.current;
    const previous = modeRef.current;
    if (next === 'source') {
      if (editor) {
        const md = editorHtmlToMarkdown(editor.getHTML());
        sourceMarkdownRef.current = md;
        setSourceMarkdown(md);
        setStats(statsFor(md));
        sourceEditedRef.current = false;
      }
    } else if (previous === 'source' && editor) {
      if (sourceEditedRef.current) {
        try {
          const html = markdownToHtml(sourceMarkdownRef.current);
          editor.commands.setContent(html, false);
          sourceEditedRef.current = false;
          markDirty();
        } catch {
          toast.error(tRef.current('saveErrorToast'));
          return;
        }
      }
    }
    modeRef.current = next;
    setMode(next);
    if (next === 'edit') {
      window.setTimeout(() => editorRef.current?.commands.focus(), 0);
    }
  };

  const handleInternalLinkClick = useCallback(
    (targetId: string, missing: boolean) => {
      if (missing) {
        toast.error(tRef.current('linkTargetMissing'));
        return;
      }
      openNote(targetId);
      useUiStore.getState().setMobilePanel('none');
    },
    [openNote],
  );

  const handleAttachmentAdded = useCallback(
    (attachment: AttachmentDTO) => {
      const cache = useNoteCacheStore.getState();
      const current = cache.details[noteId] ?? noteRef.current;
      const attachments = [
        ...(current?.attachments ?? []).filter((item) => item.id !== attachment.id),
        attachment,
      ];
      cache.patchDetail(noteId, { attachments });
    },
    [noteId],
  );

  const handleToggleFlag = async (flag: 'pinned' | 'favorite') => {
    const current = noteRef.current;
    if (!current) return;
    const next = !current[flag];
    try {
      const result = await apiFetch<{ pinned: boolean; favorite: boolean }>(`/api/negar/notes/${noteId}/meta`, {
        method: 'PATCH',
        body: { [flag]: next },
      });
      const latest = noteRef.current;
      if (latest) {
        const updated = { ...latest, pinned: result.pinned, favorite: result.favorite };
        noteRef.current = updated;
        setNote(updated);
      }
      useWorkspaceStore.getState().updateNoteSummary(noteId, {
        pinned: result.pinned,
        favorite: result.favorite,
      });
      useNoteCacheStore.getState().patchDetail(noteId, {
        pinned: result.pinned,
        favorite: result.favorite,
      });
    } catch (error) {
      toast.error(errorMessage(error, localeRef.current));
    }
  };

  // Attachments panel can insert an uploaded image into the active note's editor body.
  useEffect(() => {
    const onInsertImage = (event: Event) => {
      const detail = (event as CustomEvent<{ url?: string; alt?: string; noteId?: string }>).detail;
      if (!detail?.url) return;
      if (!active) return;
      if (detail.noteId !== undefined && detail.noteId !== noteId) return;
      const editor = editorRef.current;
      if (!editor) return;
      if (modeRef.current === 'source') {
        // Keep pending Markdown source edits before switching back to the rich editor.
        if (sourceEditedRef.current) {
          try {
            editor.commands.setContent(markdownToHtml(sourceMarkdownRef.current), false);
            sourceEditedRef.current = false;
          } catch {
            toast.error(tRef.current('saveErrorToast'));
            return;
          }
        }
      }
      if (modeRef.current !== 'edit') {
        modeRef.current = 'edit';
        setMode('edit');
      }
      editor
        .chain()
        .focus()
        .setImage({ src: detail.url, alt: detail.alt ?? '' })
        .run();
      markDirty();
    };
    window.addEventListener('negar:insert-image', onInsertImage);
    return () => window.removeEventListener('negar:insert-image', onInsertImage);
  }, [active, markDirty, noteId]);

  // Export asks the active editor to flush pending edits before the server renders the file.
  useEffect(() => {
    const onFlush = (event: Event) => {
      const detail = (event as CustomEvent<{ noteId?: string; done?: (ok: boolean) => void }>).detail;
      const done = detail?.done;
      if (!done || detail.noteId !== noteId || !active) return;
      if (!dirtyRef.current && statusRef.current === 'saved') {
        done(true);
        return;
      }
      void saveNowRef.current('manual', { silent: true }).then(() => {
        done(statusRef.current === 'saved' && !dirtyRef.current);
      });
    };
    window.addEventListener('negar:flush-note', onFlush);
    return () => window.removeEventListener('negar:flush-note', onFlush);
  }, [active, noteId]);

  const handleUseServer = () => {
    const latest = conflictNoteRef.current;
    if (!latest) return;
    removeLocalDraft(noteId);
    applyServerNote(latest);
  };

  const handleKeepMine = async () => {
    await saveNowRef.current('manual', { force: true });
  };

  const handleDiscardDraft = async () => {
    removeLocalDraft(noteId);
    recoveredDraftRef.current = null;
    setDraftBanner(null);
    dirtyRef.current = false;
    try {
      const { note: incoming } = await apiFetch<{ note: NoteDetailDTO }>(`/api/negar/notes/${noteId}`);
      applyServerNote(incoming);
    } catch (error) {
      toast.error(errorMessage(error, localeRef.current));
    }
  };

  const handleCloseTab = () => {
    useUiStore.getState().closeTab(noteId);
  };

  // Source mode: select and scroll to the first search match in the Markdown textarea.
  useEffect(() => {
    if (!active || viewMode !== 'source' || !searchTarget || searchTarget.noteId !== noteId) return;
    const needle = searchTarget.query.trim().toLocaleLowerCase('fa');
    if (!needle) return;
    const text = sourceMarkdownRef.current;
    const index = text.toLocaleLowerCase('fa').indexOf(needle);
    if (index < 0) return;
    const timer = window.setTimeout(() => {
      const element = sourceRef.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(index, index + needle.length);
      const line = text.slice(0, index).split('\n').length - 1;
      element.scrollTop = Math.max(0, line * 24 - element.clientHeight / 3);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [active, viewMode, searchTarget, noteId, sourceMarkdown]);

  /* ------------------------------- render -------------------------------- */

  if (loading && !note) {
    return (
      <div className="flex h-full flex-col bg-surface px-4 pt-5 sm:px-8" role="status" aria-label={t('loading')}>
        <span className="sr-only">{t('loading')}</span>
        <div className="mx-auto w-full" style={{ maxWidth: 'var(--content-max-width, 768px)' }}>
          <div className="skeleton h-3.5 w-40" />
          <div className="mt-5 skeleton h-9 w-2/3" />
          <div className="mt-5 flex gap-2">
            <div className="skeleton h-9 w-40 rounded-xl" />
            <div className="ms-auto skeleton h-8 w-8" />
            <div className="skeleton h-8 w-8" />
          </div>
          <div className="mt-6 skeleton h-10 w-full rounded-xl" />
          <div className="mt-9 space-y-3.5">
            <div className="skeleton h-4 w-full" />
            <div className="skeleton h-4 w-11/12" />
            <div className="skeleton h-4 w-4/5" />
            <div className="skeleton h-4 w-10/12" />
            <div className="skeleton h-4 w-2/3" />
          </div>
        </div>
      </div>
    );
  }

  if (loadError && !note) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center shadow-sm">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-danger-soft text-danger">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-semibold text-ink">{t('appLoadError')}</p>
          <p className="mt-1 text-[13px] leading-6 text-muted">{loadError}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={() => void loadNote()}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              {t('retry')}
            </Button>
            <Button variant="secondary" onClick={handleCloseTab}>
              <X className="h-4 w-4" aria-hidden />
              {t('tabClose')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!note) return null;

  const pathNames = folderPathNames(folders, note.folderId);
  const workspaceName = snapshot?.workspace.name ?? '';
  const breadcrumb = [workspaceName, ...pathNames].filter(Boolean);

  const statusMeta: Record<SaveStatus, { label: string; className: string; icon: React.ReactNode }> = {
    saved: {
      label: t('statusSaved'),
      className: 'text-success',
      icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />,
    },
    saving: {
      label: t('statusSaving'),
      className: 'text-muted',
      icon: <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />,
    },
    unsaved: {
      label: t('statusUnsaved'),
      className: 'text-warning',
      icon: <PencilLine className="h-3.5 w-3.5" aria-hidden />,
    },
    error: {
      label: t('statusError'),
      className: 'text-danger',
      icon: <AlertCircle className="h-3.5 w-3.5" aria-hidden />,
    },
    conflict: {
      label: t('statusConflict'),
      className: 'text-danger',
      icon: <AlertTriangle className="h-3.5 w-3.5" aria-hidden />,
    },
  };
  const currentStatus = statusMeta[status];

  const modeButton = (value: EditorMode, label: string, icon: React.ReactNode) => (
    <Tip key={value} label={label}>
      <button
        type="button"
        onClick={() => handleModeChange(value)}
        aria-label={label}
        aria-pressed={mode === value}
        className={cn(
          'icon-btn icon-btn-sm',
          mode === value ? 'bg-surface text-primary-strong shadow-sm' : 'text-muted',
        )}
      >
        {icon}
      </button>
    </Tip>
  );

  const activeSearchQuery = active && searchTarget?.noteId === noteId ? searchTarget.query : '';
  const activeSearchNonce = active && searchTarget?.noteId === noteId ? searchTarget.nonce : 0;

  return (
    <div className={cn('note-pane-shell relative flex h-full min-h-0 flex-col bg-surface', focusMode && 'py-2')}>
      {/* Three compact capsules in one row: modes (start), tools (middle), actions (end). */}
      <div className="no-print flex shrink-0 items-center gap-1.5 px-2 pt-2 sm:px-3">
        <div
          className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-surface-2/70 p-0.5 shadow-[var(--shadow-xs)]"
          role="group"
          aria-label={t('modeEdit')}
        >
          {canWrite ? modeButton('edit', t('modeEdit'), <PencilLine className="h-4 w-4" aria-hidden />) : null}
          {canWrite ? modeButton('source', t('modeSource'), <FileCode2 className="h-4 w-4" aria-hidden />) : null}
          {modeButton('read', t('modeRead'), <BookOpen className="h-4 w-4" aria-hidden />)}
        </div>

        <div className="min-w-0 flex-1">
          {viewMode === 'edit' && (settings?.showToolbar ?? true) ? (
            <Toolbar editor={editorInstance} onOpenDialog={setDialog} />
          ) : null}
        </div>

        <div
          className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-surface-2/70 p-0.5 shadow-[var(--shadow-xs)]"
          role="group"
          aria-label={t('saveNow')}
        >
          {canWrite ? (
            <Tip label={`${t('saveNow')} (Ctrl/⌘ + S)`}>
              <button
                type="button"
                onClick={() => void saveNowRef.current('manual')}
                disabled={status === 'saving' || status === 'conflict'}
                aria-label={t('saveNow')}
                className="icon-btn icon-btn-sm icon-btn-accent"
              >
                {status === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
              </button>
            </Tip>
          ) : null}
          <Tip label={focusMode ? t('exitFocusMode') : t('focusMode')}>
            <button
              type="button"
              onClick={toggleFocusMode}
              aria-label={focusMode ? t('exitFocusMode') : t('focusMode')}
              aria-pressed={focusMode}
              className={cn('icon-btn icon-btn-sm', focusMode && 'bg-primary-soft text-primary-strong')}
            >
              <Focus className="h-4 w-4" aria-hidden />
            </button>
          </Tip>
          {canWrite ? (
            <>
              <Tip label={note.favorite ? t('noteFavoriteRemove') : t('noteFavoriteAdd')}>
                <button
                  type="button"
                  onClick={() => void handleToggleFlag('favorite')}
                  aria-label={note.favorite ? t('noteFavoriteRemove') : t('noteFavoriteAdd')}
                  aria-pressed={note.favorite}
                  className="icon-btn icon-btn-sm icon-btn-amber"
                >
                  <Star className={`h-4 w-4 ${note.favorite ? 'fill-amber-400' : ''}`} aria-hidden />
                </button>
              </Tip>
              <Tip label={note.pinned ? t('noteUnpin') : t('notePin')}>
                <button
                  type="button"
                  onClick={() => void handleToggleFlag('pinned')}
                  aria-label={note.pinned ? t('noteUnpin') : t('notePin')}
                  aria-pressed={note.pinned}
                  className="icon-btn icon-btn-sm"
                >
                  <Pin className="h-4 w-4" aria-hidden />
                </button>
              </Tip>
            </>
          ) : null}
        </div>
      </div>
      {viewMode === 'edit' && (settings?.showToolbar ?? true) ? <TableToolsRow editor={editorInstance} /> : null}

      {/* Minimal title area */}
      <div className="pane-header shrink-0 px-4 pt-2 sm:px-7">
        {viewMode === 'read' ? (
          <h1 dir="auto" className="pb-1 text-xl font-extrabold leading-[1.5] tracking-tight text-ink sm:text-2xl">
            {note.icon ? <NoteIcon icon={note.icon} size="title" className="me-1.5 inline-block align-[-0.12em]" /> : null}
            {title || t('untitled')}
          </h1>
        ) : (
          <div className="flex items-center gap-1.5">
            {note.icon ? <NoteIcon icon={note.icon} size="title" /> : null}
            <input
              dir="auto"
              value={title}
              onChange={(event) => handleTitleChange(event.target.value)}
              placeholder={t('titlePlaceholder')}
              aria-label={t('titlePlaceholder')}
              className="min-w-0 flex-1 border-none bg-transparent px-0 pb-1 pt-0 text-xl font-extrabold leading-[1.5] tracking-tight text-ink outline-none placeholder:font-semibold placeholder:text-muted/40 sm:text-2xl"
            />
          </div>
        )}

        {viewMode === 'source' ? (
          <p className="mt-1.5 rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-[11.5px] leading-5 text-muted">
            {t('sourceHint')}
          </p>
        ) : null}

        {tocOpen ? (
          <div className="ds-card-soft mt-1.5 mb-2 p-1.5">
            <p className="ds-label px-1.5 pb-1">{t('tocTitle')}</p>
            {tocItems.length === 0 ? (
              <p className="px-1.5 py-1 text-[12px] text-muted">{t('tocEmpty')}</p>
            ) : (
              <div className="scrollbar-thin max-h-36 space-y-0.5 overflow-y-auto">
                {tocItems.map((item) => (
                  <button
                    key={`${item.pos}-${item.text}`}
                    type="button"
                    onClick={() => goToHeading(item.pos)}
                    style={{ paddingInlineStart: `${Math.max(0, item.level - 1) * 12 + 6}px` }}
                    className="block w-full truncate rounded-md py-0.5 pe-2 text-start text-[11.5px] text-ink transition-colors hover:bg-surface hover:text-primary-strong"
                  >
                    {item.text}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* Banners */}
        {draftBanner ? (
          <div className="banner-warning mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-1.5 text-xs leading-6">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t('draftRecoveredTitle')}</p>
              <p className="banner-body opacity-90">{t('draftRecoveredBody')}</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="primary" size="sm" onClick={() => void saveNowRef.current('manual')} loading={status === 'saving'}>
                {t('save')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void handleDiscardDraft()}>
                {t('discardDraft')}
              </Button>
            </div>
          </div>
        ) : null}

        {status === 'conflict' ? (
          <div className="banner-danger mb-2 rounded-lg px-3 py-2.5 text-xs leading-6">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-1 h-4 w-4 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t('conflictTitle')}</p>
                <p className="banner-body mt-0.5 opacity-90">{t('conflictBody')}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={handleUseServer}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    {t('loadServerVersion')}
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => void handleKeepMine()}>
                    {t('keepMyChanges')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {status === 'error' ? (
          <div className="banner-danger mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg px-3 py-2 text-xs leading-6">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">{saveError ?? t('saveErrorToast')}</span>
            <Button variant="secondary" size="sm" onClick={() => void saveNowRef.current('manual')}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              {t('retrySave')}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Editor body */}
      <div ref={scrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 pb-16 pt-3 sm:px-7">
        <div className="mx-auto w-full" style={{ maxWidth: 'var(--content-max-width, 768px)' }}>
          <div
            className={viewMode === 'source' ? 'hidden' : undefined}
            aria-hidden={viewMode === 'source'}
            dir={settings && settings.textDirection !== 'auto' ? settings.textDirection : undefined}
          >
            <NoteEditor
              initialHtml={note.contentHtml}
              initialContent={note.contentJson}
              mode={viewMode}
              onEditor={handleEditor}
              onDirty={markDirty}
              onInternalLinkClick={handleInternalLinkClick}
              onStats={setStats}
              searchQuery={activeSearchQuery}
              searchNonce={activeSearchNonce}
            />
          </div>
          {viewMode === 'source' ? (
            <textarea
              ref={sourceRef}
              value={sourceMarkdown}
              onChange={(event) => handleSourceChange(event.target.value)}
              className="markdown-source scrollbar-thin min-h-[60vh] w-full rounded-2xl border border-line bg-surface-2/60 p-4 outline-none transition focus:border-primary focus:bg-surface focus:ring-2 focus:ring-primary/10"
              spellCheck={false}
              aria-label={t('modeSource')}
              dir="ltr"
            />
          ) : null}
        </div>
      </div>

      {/* Bottom corner boxes: breadcrumb (start) and stats/status (end). */}
      <div className="no-print flex shrink-0 items-center justify-between gap-3 px-2 pb-2 pt-1 sm:px-3">
        <div className="flex min-w-0 items-center gap-1 rounded-full border border-line bg-surface-2/60 px-2.5 py-1 text-[11px] text-muted">
          <span className="truncate" title={breadcrumb.join(' / ')}>
            {breadcrumb.join(' / ')}
          </span>
          {note.dailyDate ? (
            <span className="ms-1 inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-soft px-1.5 py-0.5 text-[10.5px] font-medium text-primary-strong">
              <CalendarDays className="h-3 w-3" aria-hidden />
              {formatDateOnly(`${note.dailyDate}T12:00:00.000Z`, locale, calendar)}
            </span>
          ) : null}
          <Tip label={tocOpen ? t('tocToggle') : t('tocToggle')}>
            <button
              type="button"
              onClick={() => {
                if (!tocOpen) setTocItems(collectToc());
                setTocOpen((value) => !value);
              }}
              aria-label={t('tocToggle')}
              aria-pressed={tocOpen}
              className={cn('icon-btn icon-btn-sm h-6 w-6', tocOpen && 'bg-primary-soft text-primary-strong')}
            >
              <List className="h-3 w-3" aria-hidden />
            </button>
          </Tip>
          <Tip label={typewriterMode ? `${t('typewriterMode')} ✓` : t('typewriterMode')}>
            <button
              type="button"
              onClick={toggleTypewriter}
              aria-label={t('typewriterMode')}
              aria-pressed={typewriterMode}
              className={cn('icon-btn icon-btn-sm h-6 w-6', typewriterMode && 'bg-primary-soft text-primary-strong')}
            >
              <AlignCenter className="h-3 w-3" aria-hidden />
            </button>
          </Tip>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-2/60 px-2.5 py-1 text-[11px] font-medium text-muted" dir="auto">
          {stats.words > 0 && mode !== 'source' ? (
            <span className="hidden items-center gap-1 sm:flex">
              <Clock3 className="h-3 w-3" aria-hidden />
              {t('wordsCount', { count: stats.words })} · {t('readingTime', { count: stats.minutes })}
            </span>
          ) : null}
          <span className={`flex items-center gap-1 ${currentStatus.className}`} aria-live="polite">
            {currentStatus.icon}
            {currentStatus.label}
          </span>
        </div>
      </div>

      <LinkDialog open={dialog === 'link'} onOpenChange={(open) => setDialog(open ? 'link' : null)} editor={editorInstance} />
      <InternalLinkDialog
        open={dialog === 'internal'}
        onOpenChange={(open) => setDialog(open ? 'internal' : null)}
        editor={editorInstance}
        currentNoteId={noteId}
      />
      <ImageDialog
        open={dialog === 'image'}
        onOpenChange={(open) => setDialog(open ? 'image' : null)}
        editor={editorInstance}
        noteId={noteId}
        onAttachmentAdded={handleAttachmentAdded}
      />
    </div>
  );
}

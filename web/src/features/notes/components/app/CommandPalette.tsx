'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CalendarDays,
  FilePlus2,
  FileText,
  Folder,
  LayoutTemplate,
  Moon,
  Search,
  Settings,
  Table2,
  Tags,
  Trash2,
  Workflow,
  PanelLeft,
  PanelRight,
  Languages,
} from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { NoteIcon } from '@/features/notes/components/ui/NoteIcon';
import { inputClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useNoteActions } from '@/features/notes/hooks/use-note-actions';
import { useCanWriteNotes } from '@/features/notes/hooks/use-notes-permissions';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { applySettingsToDocument, nextThemeMode, syncMainTheme } from '@/features/notes/lib/apply-settings';
import { cn } from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { ThemeKind, UserSettingsDTO } from '@/features/notes/lib/types';

interface PaletteItem {
  id: string;
  section: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenDialog: (dialog: string) => void;
}

export function CommandPalette({ open, onOpenChange, onOpenDialog }: CommandPaletteProps) {
  const { t, locale } = useI18n();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const { createNote } = useNoteActions();
  const canWrite = useCanWriteNotes();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const toggleTheme = async () => {
    if (!canWrite) return;
    const current = useWorkspaceStore.getState().snapshot?.settings;
    if (!current) return;
    const nextTheme: ThemeKind = nextThemeMode(current.theme);
    const optimistic: UserSettingsDTO = { ...current, theme: nextTheme };
    useWorkspaceStore.getState().setSettings(optimistic);
    applySettingsToDocument(optimistic);
    syncMainTheme(nextTheme);
    try {
      const settings = await apiFetch<UserSettingsDTO>('/api/negar/settings', { method: 'PUT', body: { theme: nextTheme } });
      useWorkspaceStore.getState().setSettings(settings);
      applySettingsToDocument(settings);
    } catch (error) {
      useWorkspaceStore.getState().setSettings(current);
      applySettingsToDocument(current);
      syncMainTheme(current.theme);
      toast.error(errorMessage(error, locale));
    }
  };

  const toggleLocale = async () => {
    if (!canWrite) return;
    try {
      const next = locale === 'fa' ? 'en' : 'fa';
      const settings = await apiFetch<UserSettingsDTO>('/api/negar/settings', { method: 'PUT', body: { locale: next } });
      useWorkspaceStore.getState().setSettings(settings);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    }
  };

  const items = useMemo<PaletteItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      onOpenChange(false);
      fn();
    };
    const commands: PaletteItem[] = [
      ...(!canWrite
        ? []
        : [
      {
        id: 'cmd:new-note',
        section: t('paletteCommands'),
        label: t('paletteNewNote'),
        hint: 'N',
        icon: <FilePlus2 className="h-4 w-4" />,
        run: closeAnd(() => {
          void createNote(null).catch((error) => toast.error(errorMessage(error, locale)));
        }),
      },
      {
        id: 'cmd:search',
        section: t('paletteCommands'),
        label: t('paletteOpenSearch'),
        hint: 'Ctrl+Shift+F',
        icon: <Search className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('search')),
      },
      {
        id: 'cmd:templates',
        section: t('paletteCommands'),
        label: t('paletteOpenTemplates'),
        icon: <LayoutTemplate className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('templates')),
      },
      {
        id: 'cmd:daily',
        section: t('paletteCommands'),
        label: t('paletteOpenDaily'),
        icon: <CalendarDays className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('daily')),
      },
      {
        id: 'cmd:bases',
        section: t('paletteCommands'),
        label: t('paletteOpenBases'),
        icon: <Table2 className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('bases')),
      },
      {
        id: 'cmd:canvas',
        section: t('paletteCommands'),
        label: t('paletteOpenCanvas'),
        icon: <Workflow className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('canvas')),
      },
      {
        id: 'cmd:tags',
        section: t('paletteCommands'),
        label: t('tagsManager'),
        icon: <Tags className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('tags')),
      },
      {
        id: 'cmd:trash',
        section: t('paletteCommands'),
        label: t('paletteOpenTrash'),
        icon: <Trash2 className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('trash')),
      },
      {
        id: 'cmd:settings',
        section: t('paletteCommands'),
        label: t('paletteOpenSettings'),
        icon: <Settings className="h-4 w-4" />,
        run: closeAnd(() => onOpenDialog('settings')),
      },
      {
        id: 'cmd:theme',
        section: t('paletteCommands'),
        label: t('paletteToggleTheme'),
        icon: <Moon className="h-4 w-4" />,
        run: closeAnd(() => void toggleTheme()),
      },
      {
        id: 'cmd:locale',
        section: t('paletteCommands'),
        label: t('paletteToggleLocale'),
        icon: <Languages className="h-4 w-4" />,
        run: closeAnd(() => void toggleLocale()),
      },
          ]),
      {
        id: 'cmd:tree',
        section: t('paletteCommands'),
        label: t('paletteToggleTree'),
        icon: <PanelRight className="h-4 w-4" />,
        run: closeAnd(() => useUiStore.getState().toggleTree()),
      },
      {
        id: 'cmd:info',
        section: t('paletteCommands'),
        label: t('paletteToggleInfo'),
        icon: <PanelLeft className="h-4 w-4" />,
        run: closeAnd(() => useUiStore.getState().toggleInfo()),
      },
    ];
    const folderItems: PaletteItem[] = (snapshot?.folders ?? []).map((folder) => ({
      id: `folder:${folder.id}`,
      section: t('paletteFolders'),
      label: folder.name,
      icon: <Folder className="h-4 w-4 text-primary" />,
      run: closeAnd(() => {
        useUiStore.getState().selectFolder(folder.id);
        useUiStore.getState().setCollapsed(folder.id, false);
        if (window.matchMedia('(min-width: 1024px)').matches) {
          if (!useUiStore.getState().treeVisible) useUiStore.getState().toggleTree();
        } else {
          useUiStore.getState().setMobilePanel('tree');
        }
      }),
    }));
    const noteItems: PaletteItem[] = (snapshot?.notes ?? []).map((note) => ({
      id: `note:${note.id}`,
      section: t('paletteNotes'),
      label: note.title || t('untitled'),
      hint: note.pinned ? t('pinnedSection') : note.favorite ? t('noteFavorite') : undefined,
      icon: note.icon ? (
        <NoteIcon icon={note.icon} size="sm" />
      ) : note.dailyDate ? (
        <CalendarDays className="h-4 w-4 text-primary" />
      ) : (
        <FileText className="h-4 w-4 text-muted" />
      ),
      run: closeAnd(() => {
        useUiStore.getState().openNote(note.id);
        useUiStore.getState().setMobilePanel('none');
      }),
    }));
    return [...commands, ...folderItems, ...noteItems];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, t, locale, onOpenChange, onOpenDialog, createNote, canWrite]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('fa');
    if (!q) {
      return [
        ...items.filter((item) => item.section === t('paletteCommands')),
        ...items.filter((item) => item.section !== t('paletteCommands')).slice(0, 6),
      ];
    }
    return items
      .filter((item) => item.label.toLocaleLowerCase('fa').includes(q) || item.section.toLocaleLowerCase('fa').includes(q))
      .slice(0, 30);
  }, [items, query, t]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-palette-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (filtered.length === 0 ? 0 : (index + 1) % filtered.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (filtered.length === 0 ? 0 : (index - 1 + filtered.length) % filtered.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      filtered[activeIndex]?.run();
    }
  };

  let lastSection = '';
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t('paletteTitle')} size="lg">
      <div className="space-y-2.5" onKeyDown={onKeyDown}>
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('palettePlaceholder')}
          className={cn(inputClass, 'h-11 text-sm')}
        />
        <div ref={listRef} className="scrollbar-thin max-h-[52vh] min-h-[200px] overflow-y-auto rounded-xl border border-line">
          {filtered.length === 0 ? (
            <p className="px-4 py-10 text-center text-xs text-muted">{t('paletteNoResults')}</p>
          ) : (
            <ul className="py-1">
              {filtered.map((item, index) => {
                const showSection = item.section !== lastSection;
                lastSection = item.section;
                return (
                  <li key={item.id}>
                    {showSection ? (
                      <p className="px-3 pb-1 pt-2 text-[12px] font-bold uppercase tracking-wide text-muted">{item.section}</p>
                    ) : null}
                    <button
                      type="button"
                      data-palette-index={index}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={item.run}
                      className={cn(
                        'flex w-full items-center gap-2.5 px-3 py-2 text-start text-[13px] transition',
                        index === activeIndex ? 'bg-primary-soft text-primary-strong' : 'text-ink hover:bg-surface-2',
                      )}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-surface-2/80">{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                      {item.hint ? <span className="shrink-0 text-[12px] text-muted">{item.hint}</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <p className="text-center text-[12px] text-muted">{t('paletteHint')}</p>
      </div>
    </Modal>
  );
}

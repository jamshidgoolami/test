'use client';

import { useState } from 'react';
import { CalendarDays, FileText, X } from 'lucide-react';
import { NoteIcon } from '@/features/notes/components/ui/NoteIcon';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import { cn } from '@/features/notes/lib/utils';

export function TabsBar() {
  const { t } = useI18n();
  const tabs = useUiStore((state) => state.tabs);
  const activeNoteId = useUiStore((state) => state.activeNoteId);
  const setActiveNote = useUiStore((state) => state.setActiveNote);
  const closeTab = useUiStore((state) => state.closeTab);
  const reorderTabs = useUiStore((state) => state.reorderTabs);
  const notes = useWorkspaceStore((state) => state.snapshot?.notes);
  const [dragId, setDragId] = useState<string | null>(null);

  if (tabs.length === 0) return null;

  return (
    <div
      className="no-print scrollbar-thin flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-surface px-2 py-1.5 sm:px-3"
      role="tablist"
      aria-label={t('appName')}
    >
      {tabs.map((tab) => {
        const summary = notes?.find((note) => note.id === tab.noteId);
        const title = summary?.title || t('untitled');
        const isActive = tab.noteId === activeNoteId;
        return (
          <div
            key={tab.noteId}
            draggable
            onDragStart={(event) => {
              setDragId(tab.noteId);
              event.dataTransfer.effectAllowed = 'move';
              try {
                event.dataTransfer.setData('text/plain', tab.noteId);
              } catch {
                // ignore
              }
            }}
            onDragEnd={() => setDragId(null)}
            onDragOver={(event) => {
              if (dragId && dragId !== tab.noteId) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              const source = dragId ?? event.dataTransfer.getData('text/plain');
              if (source) reorderTabs(source, tab.noteId);
              setDragId(null);
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                closeTab(tab.noteId);
              }
            }}
            title={t('tabsReorderHint')}
            data-active={isActive}
            className={cn(
              'tab-pill group flex h-9 max-w-[220px] min-w-[132px] shrink-0 items-center gap-1 rounded-[0.65rem] px-1.5',
              isActive ? 'text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink',
              dragId === tab.noteId && 'opacity-50',
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveNote(tab.noteId)}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-start text-[12.5px] font-medium outline-none"
            >
              {summary?.icon ? (
                <NoteIcon icon={summary.icon} size="sm" />
              ) : summary?.dailyDate ? (
                <CalendarDays className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
              ) : (
                <FileText className={cn('h-3.5 w-3.5 shrink-0', isActive ? 'text-primary' : 'text-muted')} aria-hidden />
              )}
              <span className={cn('truncate', isActive && 'font-semibold')}>{title}</span>
            </button>
            <button
              type="button"
              onClick={() => closeTab(tab.noteId)}
              aria-label={`${t('tabClose')}: ${title}`}
              title={t('tabClose')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted opacity-60 transition-colors hover:bg-surface hover:text-ink hover:opacity-100 group-hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}

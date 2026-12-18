'use client';

import { useEffect, useMemo, useState } from 'react';
import { Minimize2 } from 'lucide-react';
import { TopBar, type AppDialogKind } from './TopBar';
import { TreePanel } from './TreePanel';
import { TabsBar } from './TabsBar';
import { NotePane } from './NotePane';
import { InfoPanel } from './InfoPanel';
import { Welcome } from './Welcome';
import { ResizeHandle } from './ResizeHandle';
import { DailyNotesDialog } from './DailyNotesDialog';
import { TrashDialog } from './TrashDialog';
import { SettingsDialog } from './SettingsDialog';
import { TagManagerDialog } from './TagManagerDialog';
import { BasesWorkspace } from './BasesWorkspace';
import { CanvasWorkspace } from './CanvasWorkspace';
import { SearchDialog } from './SearchDialog';
import { TemplatesDialog } from './TemplatesDialog';
import { CommandPalette } from './CommandPalette';
import { Toaster } from '@/features/notes/components/ui/Toaster';
import { TooltipProvider } from '@/features/notes/components/ui/Tooltip';
import { ErrorBoundary } from '@/features/notes/components/ui/ErrorBoundary';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { cn } from '@/features/notes/lib/utils';
import { applySettingsToDocument } from '@/features/notes/lib/apply-settings';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { WorkspaceSnapshotDTO } from '@/features/notes/lib/types';

interface AppShellProps {
  initialData: WorkspaceSnapshotDTO;
}

export function AppShell({ initialData }: AppShellProps) {
  const { t, locale, dir } = useI18n();
  const storedSnapshot = useWorkspaceStore((state) => state.snapshot);
  const hydrate = useWorkspaceStore((state) => state.hydrate);
  const tabs = useUiStore((state) => state.tabs);
  const activeNoteId = useUiStore((state) => state.activeNoteId);
  const treeVisible = useUiStore((state) => state.treeVisible);
  const infoVisible = useUiStore((state) => state.infoVisible);
  const mobilePanel = useUiStore((state) => state.mobilePanel);
  const setMobilePanel = useUiStore((state) => state.setMobilePanel);
  const pruneTabs = useUiStore((state) => state.pruneTabs);
  const focusMode = useUiStore((state) => state.focusMode);
  const toggleFocusMode = useUiStore((state) => state.toggleFocusMode);

  const [dialog, setDialog] = useState<AppDialogKind | null>(null);
  const settings = storedSnapshot?.settings ?? initialData.settings;

  // Copy the server-rendered snapshot into the client store once after hydration.
  useEffect(() => {
    if (!useWorkspaceStore.getState().snapshot) hydrate(initialData);
  }, [hydrate, initialData]);

  // The notes area follows its own locale direction inside the main application shell;
  // <html> lang/dir and the document title stay under the main application's control.
  useEffect(() => {
    applySettingsToDocument(settings);
  }, [settings]);

  const noteIdsKey = useMemo(
    () => (storedSnapshot ? storedSnapshot.notes.map((note) => note.id).join(',') : null),
    [storedSnapshot],
  );

  // Remove tabs whose notes were deleted (or no longer exist) after a workspace refresh.
  // Wait for the client store to hydrate so restored tabs are not pruned on the first render.
  useEffect(() => {
    if (noteIdsKey === null) return;
    pruneTabs(noteIdsKey ? noteIdsKey.split(',') : []);
  }, [noteIdsKey, pruneTabs]);

  // Ctrl/Cmd + P focuses the tree search.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key.toLowerCase() === 'p' || event.code === 'KeyP')
      ) {
        event.preventDefault();
        const ui = useUiStore.getState();
        const isDesktop = window.matchMedia('(min-width: 1024px)').matches;
        if (!isDesktop) ui.setMobilePanel('tree');
        else if (!ui.treeVisible) ui.toggleTree();
        window.setTimeout(() => {
          document.getElementById('tree-search-input')?.focus();
        }, 60);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Ctrl/Cmd + K opens the command palette; Ctrl/Cmd + Shift + F opens advanced search.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (!event.shiftKey && (key === 'k' || event.code === 'KeyK')) {
        event.preventDefault();
        setDialog('palette');
      } else if (event.shiftKey && (key === 'f' || event.code === 'KeyF')) {
        event.preventDefault();
        setDialog('search');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close mobile drawers when the viewport grows to desktop size.
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) useUiStore.getState().setMobilePanel('none');
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const showNoteArea = tabs.length > 0 && activeNoteId !== null;

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas text-ink" dir={dir} lang={locale}>
        {!focusMode ? <TopBar dialog={dialog} onDialogChange={setDialog} /> : null}

        {focusMode ? (
          <button
            type="button"
            onClick={toggleFocusMode}
            className="no-print icon-btn fixed end-3 top-3 z-50 w-auto gap-1.5 border border-line bg-surface/90 px-3 text-[12.5px] font-medium text-ink shadow-[var(--shadow-md)] backdrop-blur transition hover:bg-surface"
          >
            <Minimize2 className="h-4 w-4" aria-hidden />
            {t('exitFocusMode')}
          </button>
        ) : null}

        <div className="relative flex min-h-0 flex-1">
          {!focusMode ? <TreePanel /> : null}
          {!focusMode ? <ResizeHandle side="tree" visible={treeVisible} /> : null}

          <main className="relative flex min-w-0 flex-1 flex-col bg-surface">
            {!focusMode ? <TabsBar /> : null}
            <div className="relative min-h-0 flex-1">
              {showNoteArea ? (
                tabs.map((tab) => (
                  <div
                    key={tab.noteId}
                    className={cn(
                      'absolute inset-0 min-h-0',
                      tab.noteId === activeNoteId ? 'block pane-enter' : 'hidden',
                    )}
                  >
                    <ErrorBoundary scope="note-pane" resetKey={tab.noteId}>
                      <NotePane noteId={tab.noteId} active={tab.noteId === activeNoteId} />
                    </ErrorBoundary>
                  </div>
                ))
              ) : (
                <Welcome onOpenDialog={setDialog} />
              )}
            </div>
          </main>

          {activeNoteId && !focusMode ? (
            <>
              <ResizeHandle side="info" visible={infoVisible} />
              <ErrorBoundary scope="info-panel" resetKey={activeNoteId}>
                <InfoPanel noteId={activeNoteId} />
              </ErrorBoundary>
            </>
          ) : null}

          {mobilePanel !== 'none' ? (
            <button
              type="button"
              aria-label={t('close')}
              onClick={() => setMobilePanel('none')}
              className="fixed inset-x-0 bottom-0 top-[52px] z-30 cursor-default bg-[#0b1220]/40 backdrop-blur-[2px] lg:hidden"
            />
          ) : null}
        </div>

        <Toaster />

        <DailyNotesDialog open={dialog === 'daily'} onOpenChange={(open) => setDialog(open ? 'daily' : null)} />
        <TrashDialog open={dialog === 'trash'} onOpenChange={(open) => setDialog(open ? 'trash' : null)} />
        <SettingsDialog open={dialog === 'settings'} onOpenChange={(open) => setDialog(open ? 'settings' : null)} />
        <TagManagerDialog open={dialog === 'tags'} onOpenChange={(open) => setDialog(open ? 'tags' : null)} />
        <BasesWorkspace open={dialog === 'bases'} onOpenChange={(open) => setDialog(open ? 'bases' : null)} />
        <CanvasWorkspace open={dialog === 'canvas'} onOpenChange={(open) => setDialog(open ? 'canvas' : null)} />
        <SearchDialog open={dialog === 'search'} onOpenChange={(open) => setDialog(open ? 'search' : null)} />
        <TemplatesDialog open={dialog === 'templates'} onOpenChange={(open) => setDialog(open ? 'templates' : null)} />
        <CommandPalette
          open={dialog === 'palette'}
          onOpenChange={(open) => setDialog(open ? 'palette' : null)}
          onOpenDialog={(kind) => setDialog(kind)}
        />
      </div>
    </TooltipProvider>
  );
}

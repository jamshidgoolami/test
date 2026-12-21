'use client';

import { useEffect, useState } from 'react';
import '@/features/notes/notes.css';
import { SettingsDialog } from './SettingsDialog';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { applySettingsToDocument } from '@/features/notes/lib/apply-settings';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { WorkspaceSnapshotDTO } from '@/features/notes/lib/types';

/**
 * Notes settings embedded in the main application Settings page.
 * Loads the notes workspace snapshot on demand so the section works even
 * before the notes page is opened.
 */
export function NotesSettingsPanel() {
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!snapshot);

  useEffect(() => {
    if (snapshot) {
      applySettingsToDocument(snapshot.settings);
      return;
    }
    let active = true;
    apiFetch<WorkspaceSnapshotDTO>('/api/bootstrap')
      .then((loaded) => {
        if (!active) return;
        useWorkspaceStore.getState().hydrate(loaded);
        applySettingsToDocument(loaded.settings);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(errorMessage(err, 'fa'));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [snapshot]);

  if (loading) {
    return <p className="p-4 text-[12.5px] text-ink-500">در حال بارگذاری تنظیمات یادداشت‌ها…</p>;
  }
  if (error) {
    return <p className="p-4 text-[12.5px] text-danger">{error}</p>;
  }
  return <SettingsDialog open inline onOpenChange={() => {}} />;
}

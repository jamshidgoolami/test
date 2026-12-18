'use client';

import { useCallback } from 'react';
import { apiFetch } from '@/features/notes/lib/api-client';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { DailyEnsureResultDTO, NoteDetailDTO } from '@/features/notes/lib/types';

export function useNoteActions() {
  const { t } = useI18n();
  const refresh = useWorkspaceStore((state) => state.refresh);
  const openNote = useUiStore((state) => state.openNote);

  const createNote = useCallback(
    async (
      folderId?: string | null,
      options?: { title?: string; newTab?: boolean; silent?: boolean; templateId?: string | null },
    ): Promise<NoteDetailDTO> => {
      const { note } = await apiFetch<{ note: NoteDetailDTO }>('/api/negar/notes', {
        method: 'POST',
        body: {
          folderId: folderId ?? null,
          ...(options?.title ? { title: options.title } : {}),
          ...(options?.templateId ? { templateId: options.templateId } : {}),
        },
      });
      await refresh();
      openNote(note.id, { newTab: options?.newTab });
      useUiStore.getState().setMobilePanel('none');
      if (!options?.silent) toast.success(t('noteCreatedToast'));
      return note;
    },
    [openNote, refresh, t],
  );

  const openDaily = useCallback(
    async (date: string): Promise<DailyEnsureResultDTO> => {
      const result = await apiFetch<DailyEnsureResultDTO>(`/api/negar/daily/${date}`, { method: 'POST' });
      await refresh();
      openNote(result.note.id);
      useUiStore.getState().setMobilePanel('none');
      if (result.created) toast.success(t('dailyCreatedToast'));
      else if (result.restored) toast.success(t('dailyRestoredToast'));
      return result;
    },
    [openNote, refresh, t],
  );

  return { createNote, openDaily };
}

'use client';

import { create } from 'zustand';
import { apiFetch } from '@/features/notes/lib/api-client';
import type {
  FolderDTO,
  NoteSummaryDTO,
  UserSettingsDTO,
  WorkspaceSnapshotDTO,
} from '@/features/notes/lib/types';

interface WorkspaceState {
  snapshot: WorkspaceSnapshotDTO | null;
  hydrate: (snapshot: WorkspaceSnapshotDTO) => void;
  refresh: () => Promise<WorkspaceSnapshotDTO>;
  setSettings: (settings: UserSettingsDTO) => void;
  updateNoteSummary: (noteId: string, patch: Partial<NoteSummaryDTO>) => void;
  updateFolder: (folderId: string, patch: Partial<FolderDTO>) => void;
  removeFolderLocal: (folderId: string) => void;
}

// Only the newest refresh may write to the store. Older in-flight responses are ignored
// so a slow request can not overwrite fresher workspace data.
let refreshSeq = 0;
let latestAppliedSeq = 0;

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  snapshot: null,
  hydrate: (snapshot) => set({ snapshot }),
  refresh: () => {
    // Every call starts a new request so data after a mutation is never stale. A slower,
    // older response is ignored and can not overwrite a newer snapshot.
    const seq = ++refreshSeq;
    return apiFetch<WorkspaceSnapshotDTO>('/api/negar/bootstrap').then((snapshot) => {
      if (seq >= latestAppliedSeq) {
        latestAppliedSeq = seq;
        set({ snapshot });
      }
      return snapshot;
    });
  },
  setSettings: (settings) => {
    const snapshot = get().snapshot;
    if (!snapshot) return;
    set({ snapshot: { ...snapshot, settings } });
  },
  updateNoteSummary: (noteId, patch) => {
    const snapshot = get().snapshot;
    if (!snapshot) return;
    set({
      snapshot: {
        ...snapshot,
        notes: snapshot.notes.map((note) => (note.id === noteId ? { ...note, ...patch } : note)),
      },
    });
  },
  updateFolder: (folderId, patch) => {
    const snapshot = get().snapshot;
    if (!snapshot) return;
    set({
      snapshot: {
        ...snapshot,
        folders: snapshot.folders.map((folder) => (folder.id === folderId ? { ...folder, ...patch } : folder)),
      },
    });
  },
  removeFolderLocal: (folderId) => {
    const snapshot = get().snapshot;
    if (!snapshot) return;
    set({
      snapshot: { ...snapshot, folders: snapshot.folders.filter((folder) => folder.id !== folderId) },
    });
  },
}));

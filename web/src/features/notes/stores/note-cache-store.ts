'use client';

import { create } from 'zustand';
import type { NoteDetailDTO } from '@/features/notes/lib/types';

interface NoteCacheState {
  details: Record<string, NoteDetailDTO>;
  reloadTicks: Record<string, number>;
  setDetail: (note: NoteDetailDTO) => void;
  patchDetail: (noteId: string, patch: Partial<NoteDetailDTO>) => void;
  removeDetail: (noteId: string) => void;
  requestReload: (noteId: string) => void;
}

export const useNoteCacheStore = create<NoteCacheState>((set) => ({
  details: {},
  reloadTicks: {},
  setDetail: (note) => set((state) => ({ details: { ...state.details, [note.id]: note } })),
  patchDetail: (noteId, patch) =>
    set((state) => {
      const existing = state.details[noteId];
      if (!existing) return state;
      return { details: { ...state.details, [noteId]: { ...existing, ...patch } } };
    }),
  removeDetail: (noteId) =>
    set((state) => {
      const next = { ...state.details };
      delete next[noteId];
      return { details: next };
    }),
  requestReload: (noteId) =>
    set((state) => ({
      reloadTicks: { ...state.reloadTicks, [noteId]: (state.reloadTicks[noteId] ?? 0) + 1 },
    })),
}));

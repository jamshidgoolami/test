'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  DEFAULT_TOOLBAR_HIDDEN,
  normalizeToolbarHidden,
  normalizeToolbarOrder,
  TOOLBAR_TOOL_IDS,
  type ToolbarToolId,
} from '@/features/notes/lib/toolbar-config';

export interface Tab {
  noteId: string;
}

export type MobilePanel = 'none' | 'tree' | 'info';

interface TreeSections {
  pinned: boolean;
  recent: boolean;
}

interface UiState {
  tabs: Tab[];
  activeNoteId: string | null;
  treeVisible: boolean;
  infoVisible: boolean;
  treeWidth: number;
  infoWidth: number;
  selectedFolderId: string | null;
  collapsedFolders: Record<string, boolean>;
  mobilePanel: MobilePanel;
  focusMode: boolean;
  typewriterMode: boolean;
  treeSections: TreeSections;
  searchTarget: { noteId: string; query: string; nonce: number } | null;
  toolbarOrder: ToolbarToolId[];
  toolbarHidden: ToolbarToolId[];

  setSearchTarget: (target: { noteId: string; query: string } | null) => void;
  toggleToolbarTool: (id: ToolbarToolId) => void;
  moveToolbarTool: (id: ToolbarToolId, direction: -1 | 1) => void;
  reorderToolbarTool: (sourceId: ToolbarToolId, targetId: ToolbarToolId) => void;
  resetToolbar: () => void;
  openNote: (noteId: string, options?: { newTab?: boolean }) => void;
  closeTab: (noteId: string) => void;
  reorderTabs: (sourceId: string, targetId: string) => void;
  setActiveNote: (noteId: string | null) => void;
  pruneTabs: (validIds: string[]) => void;
  toggleTree: () => void;
  toggleInfo: () => void;
  toggleFocusMode: () => void;
  toggleTypewriter: () => void;
  toggleTreeSection: (section: keyof TreeSections) => void;
  setMobilePanel: (panel: MobilePanel) => void;
  setTreeWidth: (width: number) => void;
  setInfoWidth: (width: number) => void;
  selectFolder: (folderId: string | null) => void;
  toggleCollapsed: (folderId: string) => void;
  setCollapsed: (folderId: string, collapsed: boolean) => void;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      tabs: [],
      activeNoteId: null,
      treeVisible: true,
      infoVisible: true,
      treeWidth: 292,
      infoWidth: 304,
      selectedFolderId: null,
      collapsedFolders: {},
      mobilePanel: 'none',
      focusMode: false,
      typewriterMode: false,
      treeSections: { pinned: true, recent: true },
      searchTarget: null,
      toolbarOrder: [...TOOLBAR_TOOL_IDS],
      toolbarHidden: [...DEFAULT_TOOLBAR_HIDDEN],

      setSearchTarget: (target) =>
        set({ searchTarget: target ? { ...target, nonce: Date.now() } : null }),
      toggleToolbarTool: (id) =>
        set((state) => {
          const hidden = state.toolbarHidden.includes(id)
            ? state.toolbarHidden.filter((item) => item !== id)
            : [...state.toolbarHidden, id];
          return { toolbarHidden: normalizeToolbarHidden(hidden) };
        }),
      moveToolbarTool: (id, direction) =>
        set((state) => {
          const order = normalizeToolbarOrder(state.toolbarOrder);
          const index = order.indexOf(id);
          const target = index + direction;
          if (index < 0 || target < 0 || target >= order.length) return {};
          [order[index], order[target]] = [order[target], order[index]];
          return { toolbarOrder: order };
        }),
      reorderToolbarTool: (sourceId, targetId) =>
        set((state) => {
          if (sourceId === targetId) return {};
          const order = normalizeToolbarOrder(state.toolbarOrder);
          const from = order.indexOf(sourceId);
          const to = order.indexOf(targetId);
          if (from < 0 || to < 0) return {};
          const [moved] = order.splice(from, 1);
          order.splice(to, 0, moved);
          return { toolbarOrder: order };
        }),
      resetToolbar: () =>
        set({ toolbarOrder: [...TOOLBAR_TOOL_IDS], toolbarHidden: [...DEFAULT_TOOLBAR_HIDDEN] }),
      openNote: (noteId, _options) => {
        const { tabs } = get();
        const exists = tabs.some((tab) => tab.noteId === noteId);
        const nextTabs = exists ? tabs : [...tabs, { noteId }];
        set({ tabs: nextTabs, activeNoteId: noteId });
      },
      closeTab: (noteId) => {
        const { tabs, activeNoteId } = get();
        const index = tabs.findIndex((tab) => tab.noteId === noteId);
        if (index < 0) return;
        const nextTabs = tabs.filter((tab) => tab.noteId !== noteId);
        let nextActive = activeNoteId;
        if (activeNoteId === noteId) {
          const neighbour = nextTabs[index] ?? nextTabs[index - 1] ?? null;
          nextActive = neighbour?.noteId ?? null;
        }
        set({ tabs: nextTabs, activeNoteId: nextActive });
      },
      reorderTabs: (sourceId, targetId) => {
        if (sourceId === targetId) return;
        const { tabs } = get();
        const from = tabs.findIndex((tab) => tab.noteId === sourceId);
        const to = tabs.findIndex((tab) => tab.noteId === targetId);
        if (from < 0 || to < 0) return;
        const next = [...tabs];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        set({ tabs: next });
      },
      setActiveNote: (noteId) => set({ activeNoteId: noteId }),
      pruneTabs: (validIds) => {
        const valid = new Set(validIds);
        const { tabs, activeNoteId } = get();
        const nextTabs = tabs.filter((tab) => valid.has(tab.noteId));
        const nextActive =
          activeNoteId && valid.has(activeNoteId) ? activeNoteId : (nextTabs[0]?.noteId ?? null);
        if (nextTabs.length !== tabs.length || nextActive !== activeNoteId) {
          set({ tabs: nextTabs, activeNoteId: nextActive });
        }
      },
      toggleTree: () => set((state) => ({ treeVisible: !state.treeVisible })),
      toggleInfo: () => set((state) => ({ infoVisible: !state.infoVisible })),
      toggleFocusMode: () => set((state) => ({ focusMode: !state.focusMode })),
      toggleTypewriter: () => set((state) => ({ typewriterMode: !state.typewriterMode })),
      toggleTreeSection: (section) =>
        set((state) => ({
          treeSections: { ...state.treeSections, [section]: !state.treeSections[section] },
        })),
      setMobilePanel: (panel) => set({ mobilePanel: panel }),
      setTreeWidth: (width) => set({ treeWidth: clamp(width, 232, 460) }),
      setInfoWidth: (width) => set({ infoWidth: clamp(width, 264, 440) }),
      selectFolder: (folderId) => set({ selectedFolderId: folderId }),
      toggleCollapsed: (folderId) =>
        set((state) => ({
          collapsedFolders: {
            ...state.collapsedFolders,
            [folderId]: !state.collapsedFolders[folderId],
          },
        })),
      setCollapsed: (folderId, collapsed) =>
        set((state) => ({
          collapsedFolders: { ...state.collapsedFolders, [folderId]: collapsed },
        })),
    }),
    {
      name: 'negar-ui-v1',
      partialize: (state) => ({
        tabs: state.tabs,
        activeNoteId: state.activeNoteId,
        treeVisible: state.treeVisible,
        infoVisible: state.infoVisible,
        treeWidth: state.treeWidth,
        infoWidth: state.infoWidth,
        selectedFolderId: state.selectedFolderId,
        collapsedFolders: state.collapsedFolders,
        focusMode: state.focusMode,
        typewriterMode: state.typewriterMode,
        treeSections: state.treeSections,
        toolbarOrder: state.toolbarOrder,
        toolbarHidden: state.toolbarHidden,
      }),
    },
  ),
);

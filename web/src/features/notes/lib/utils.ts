import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { FolderDTO } from '@/features/notes/lib/types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Runs a UI state change inside the View Transitions API when the browser supports it. */
export function withViewTransition(action: () => void): void {
  if (typeof document === 'undefined') {
    action();
    return;
  }
  const doc = document as Document & { startViewTransition?: (callback: () => void) => unknown };
  if (typeof doc.startViewTransition === 'function') {
    try {
      doc.startViewTransition(action);
      return;
    } catch {
      // fall back to a normal update
    }
  }
  action();
}

export interface FolderTreeNode extends FolderDTO {
  children: FolderTreeNode[];
}

export function buildFolderTree(folders: FolderDTO[]): FolderTreeNode[] {
  const nodes = new Map<string, FolderTreeNode>();
  for (const folder of folders) nodes.set(folder.id, { ...folder, children: [] });
  const roots: FolderTreeNode[] = [];
  for (const folder of folders) {
    const node = nodes.get(folder.id)!;
    const parent = folder.parentId ? nodes.get(folder.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const sort = (list: FolderTreeNode[]) => {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
    list.forEach((node) => sort(node.children));
  };
  sort(roots);
  return roots;
}

/** Returns folder names from root to the given folder. */
export function folderPathNames(folders: FolderDTO[], folderId: string | null | undefined): string[] {
  if (!folderId) return [];
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  const seen = new Set<string>();
  let current = byId.get(folderId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return names;
}

export function isDescendantFolder(folders: FolderDTO[], ancestorId: string, candidateId: string): boolean {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const seen = new Set<string>();
  let current = byId.get(candidateId);
  while (current && !seen.has(current.id)) {
    if (current.id === ancestorId) return true;
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Stable non-cryptographic hash for UI keys only. */
export function localDraftKey(noteId: string): string {
  return `negar:draft:${noteId}`;
}

export interface LocalDraft {
  noteId: string;
  title: string;
  contentJson: Record<string, unknown>;
  contentHtml: string;
  markdownDraft: string | null;
  mode: 'edit' | 'source' | 'read';
  baseVersion: number;
  savedAt: string;
}

export function readLocalDraft(noteId: string): LocalDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(localDraftKey(noteId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalDraft;
    if (!parsed || parsed.noteId !== noteId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeLocalDraft(draft: LocalDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(localDraftKey(draft.noteId), JSON.stringify(draft));
  } catch {
    // localStorage can be unavailable (private mode/quota); the in-memory state still holds the changes.
  }
}

export function removeLocalDraft(noteId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(localDraftKey(noteId));
  } catch {
    // ignore
  }
}

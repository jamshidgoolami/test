import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';

/** True unless the server snapshot explicitly says the NetWatch session is read-only. */
export function useCanWriteNotes(): boolean {
  return useWorkspaceStore((state) => state.snapshot?.permissions?.write !== false);
}

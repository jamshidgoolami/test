import { resetDefaultWorkspaceCache } from './workspace';

/** Resets in-memory workspace/identity caches after a full database restore. */
export function workspaceServiceReset(): void {
  resetDefaultWorkspaceCache();
}

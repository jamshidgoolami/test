import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db';
import { folders, notes, trashItems } from '../db/schema';
import { AppError } from '../errors';
import {
  folderDto,
  getSubtreeFolderIds,
  nextSortOrder,
  requireActiveFolder,
} from './shared';
import type { FolderDTO, RoleContext } from '../types';

export async function createFolder(
  ctx: RoleContext,
  input: { name: string; parentId?: string | null },
): Promise<FolderDTO> {
  const name = input.name.trim();
  if (!name) throw new AppError('VALIDATION_ERROR', 'Folder name is required', 422);
  return db.transaction(async (tx) => {
    const parentId = input.parentId ?? null;
    if (parentId) await requireActiveFolder(tx, ctx.workspaceId, parentId);
    const sortOrder = await nextSortOrder(tx, ctx.workspaceId, parentId);
    const [row] = await tx
      .insert(folders)
      .values({
        workspaceId: ctx.workspaceId,
        parentId,
        name: name.slice(0, 120),
        sortOrder,
      })
      .returning();
    return folderDto(row);
  });
}

export async function updateFolder(
  ctx: RoleContext,
  folderId: string,
  input: { name?: string; pinned?: boolean },
): Promise<FolderDTO> {
  const current = await requireActiveFolder(db, ctx.workspaceId, folderId);
  let name: string | undefined;
  if (input.name !== undefined) {
    name = input.name.trim().slice(0, 120);
    if (!name) throw new AppError('VALIDATION_ERROR', 'Folder name is required', 422);
  }
  const [row] = await db
    .update(folders)
    .set({
      ...(name !== undefined ? { name } : {}),
      ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      updatedAt: new Date(),
    })
    .where(eq(folders.id, current.id))
    .returning();
  return folderDto(row);
}

/**
 * Soft-deletes a folder together with all active descendants (folders and notes).
 * One timestamp is used as a batch marker so that restore can bring back exactly
 * this batch, while items that were already in the trash stay there.
 */
export async function deleteFolder(ctx: RoleContext, folderId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const folder = await requireActiveFolder(tx, ctx.workspaceId, folderId);
    if (folder.systemKey) {
      throw new AppError('SYSTEM_FOLDER', 'Structural folders cannot be deleted', 409);
    }
    const folderIds = await getSubtreeFolderIds(tx, ctx.workspaceId, folderId);
    const now = new Date();
    await tx
      .update(folders)
      .set({ deletedAt: now })
      .where(
        and(
          eq(folders.workspaceId, ctx.workspaceId),
          inArray(folders.id, folderIds),
          isNull(folders.deletedAt),
        ),
      );
    await tx
      .update(notes)
      .set({ deletedAt: now })
      .where(
        and(
          eq(notes.workspaceId, ctx.workspaceId),
          inArray(notes.folderId, folderIds),
          isNull(notes.deletedAt),
        ),
      );
    await tx
      .insert(trashItems)
      .values({
        workspaceId: ctx.workspaceId,
        itemType: 'folder',
        itemId: folder.id,
        name: folder.name,
        originalParentId: folder.parentId,
        deletedById: ctx.userId,
        deletedAt: now,
      })
      .onConflictDoNothing();
  });
}

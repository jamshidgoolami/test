import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { attachments, folders, notes, trashItems, type TrashItemRow } from '../db/schema';
import { AppError } from '../errors';
import { getStorage } from '../storage';
import {
  ensureInboxFolder,
  getSubtreeFolderIds,
  iso,
  type DbLike,
} from './shared';
import type { RoleContext, TrashItemDTO } from '../types';

function trashDto(row: TrashItemRow): TrashItemDTO {
  return {
    id: row.id,
    itemType: row.itemType,
    itemId: row.itemId,
    name: row.name,
    deletedAt: iso(row.deletedAt),
    originalParentId: row.originalParentId,
  };
}

/**
 * Lists trash entries whose targets are still soft-deleted. Uses two batched ID queries
 * instead of one query per entry, and never writes during a GET request.
 */
export async function listTrash(ctx: RoleContext): Promise<TrashItemDTO[]> {
  const rows = await db
    .select()
    .from(trashItems)
    .where(eq(trashItems.workspaceId, ctx.workspaceId))
    .orderBy(desc(trashItems.deletedAt));
  if (rows.length === 0) return [];

  const noteIds = [...new Set(rows.filter((row) => row.itemType === 'note').map((row) => row.itemId))];
  const folderIds = [...new Set(rows.filter((row) => row.itemType === 'folder').map((row) => row.itemId))];
  const [noteRows, folderRows] = await Promise.all([
    noteIds.length > 0
      ? db
          .select({ id: notes.id, deletedAt: notes.deletedAt })
          .from(notes)
          .where(and(eq(notes.workspaceId, ctx.workspaceId), inArray(notes.id, noteIds)))
      : Promise.resolve([]),
    folderIds.length > 0
      ? db
          .select({ id: folders.id, deletedAt: folders.deletedAt })
          .from(folders)
          .where(and(eq(folders.workspaceId, ctx.workspaceId), inArray(folders.id, folderIds)))
      : Promise.resolve([]),
  ]);
  const trashedNotes = new Set(noteRows.filter((row) => row.deletedAt).map((row) => row.id));
  const trashedFolders = new Set(folderRows.filter((row) => row.deletedAt).map((row) => row.id));
  return rows
    .filter((row) =>
      row.itemType === 'note' ? trashedNotes.has(row.itemId) : trashedFolders.has(row.itemId),
    )
    .map(trashDto);
}

export async function countTrash(ctx: RoleContext): Promise<number> {
  return (await listTrash(ctx)).length;
}

/**
 * Restores a trashed note or folder (with the exact batch of descendants deleted with it).
 * If the original parent is gone, the item is restored to the workspace root / inbox.
 */
export async function restoreTrashItem(
  ctx: RoleContext,
  trashId: string,
): Promise<{ itemType: 'folder' | 'note'; itemId: string }> {
  return db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(trashItems)
      .where(and(eq(trashItems.id, trashId), eq(trashItems.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!item) throw new AppError('TRASH_ITEM_NOT_FOUND', 'Trash item not found', 404);

    if (item.itemType === 'note') {
      const [note] = await tx
        .select()
        .from(notes)
        .where(and(eq(notes.id, item.itemId), eq(notes.workspaceId, ctx.workspaceId)))
        .limit(1);
      if (!note) throw new AppError('TRASH_ITEM_NOT_FOUND', 'The original note no longer exists', 404);
      if (!note.deletedAt) {
        await tx.delete(trashItems).where(eq(trashItems.id, item.id));
        return { itemType: 'note', itemId: note.id };
      }
      const [folder] = await tx
        .select({ id: folders.id, deletedAt: folders.deletedAt })
        .from(folders)
        .where(and(eq(folders.id, note.folderId), eq(folders.workspaceId, ctx.workspaceId)))
        .limit(1);
      let folderId = note.folderId;
      if (!folder || folder.deletedAt) {
        const inbox = await ensureInboxFolder(tx, ctx.workspaceId, ctx.locale);
        folderId = inbox.id;
      }
      await tx.update(notes).set({ deletedAt: null, folderId }).where(eq(notes.id, note.id));
      await tx.delete(trashItems).where(eq(trashItems.id, item.id));
      return { itemType: 'note', itemId: note.id };
    }

    const [folder] = await tx
      .select()
      .from(folders)
      .where(and(eq(folders.id, item.itemId), eq(folders.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!folder) throw new AppError('TRASH_ITEM_NOT_FOUND', 'The original folder no longer exists', 404);
    if (!folder.deletedAt) {
      await tx.delete(trashItems).where(eq(trashItems.id, item.id));
      return { itemType: 'folder', itemId: folder.id };
    }

    const batchTime = folder.deletedAt;
    const folderIds = await getSubtreeFolderIds(tx, ctx.workspaceId, folder.id);

    let parentId = folder.parentId;
    if (parentId) {
      const [parent] = await tx
        .select({ id: folders.id, deletedAt: folders.deletedAt })
        .from(folders)
        .where(and(eq(folders.id, parentId), eq(folders.workspaceId, ctx.workspaceId)))
        .limit(1);
      if (!parent || parent.deletedAt) parentId = null;
    }

    // Restore the whole batch without flattening the internal hierarchy.
    await tx
      .update(folders)
      .set({ deletedAt: null })
      .where(
        and(
          eq(folders.workspaceId, ctx.workspaceId),
          inArray(folders.id, folderIds),
          eq(folders.deletedAt, batchTime),
        ),
      );
    if (parentId !== folder.parentId) {
      // Only the restored root may need a new parent (when its old parent is gone).
      await tx.update(folders).set({ parentId }).where(eq(folders.id, folder.id));
    }
    await tx
      .update(notes)
      .set({ deletedAt: null })
      .where(
        and(
          eq(notes.workspaceId, ctx.workspaceId),
          inArray(notes.folderId, folderIds),
          eq(notes.deletedAt, batchTime),
        ),
      );
    await tx.delete(trashItems).where(eq(trashItems.id, item.id));
    return { itemType: 'folder', itemId: folder.id };
  });
}

interface PermanentResult {
  storageKeys: string[];
  deleted: boolean;
}

async function permanentlyDeleteRow(
  tx: DbLike,
  ctx: RoleContext,
  item: TrashItemRow,
): Promise<PermanentResult> {
  let storageKeys: string[] = [];

  if (item.itemType === 'note') {
    const [note] = await tx
      .select({ id: notes.id })
      .from(notes)
      .where(and(eq(notes.id, item.itemId), eq(notes.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (note) {
      const atts = await tx
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .where(eq(attachments.noteId, note.id));
      storageKeys = atts.map((row) => row.storageKey);
      await tx.delete(notes).where(eq(notes.id, note.id));
    }
    await tx.delete(trashItems).where(eq(trashItems.id, item.id));
    return { storageKeys, deleted: true };
  }

  const folderIds = await getSubtreeFolderIds(tx, ctx.workspaceId, item.itemId);
  const noteRows = await tx
    .select({ id: notes.id })
    .from(notes)
    .where(and(eq(notes.workspaceId, ctx.workspaceId), inArray(notes.folderId, folderIds)));
  const noteIds = noteRows.map((row) => row.id);
  if (noteIds.length > 0) {
    const atts = await tx
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .where(inArray(attachments.noteId, noteIds));
    storageKeys = atts.map((row) => row.storageKey);
  }

  const [folder] = await tx
    .select({ id: folders.id })
    .from(folders)
    .where(and(eq(folders.id, item.itemId), eq(folders.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (folder) {
    // Cascades to descendant folders, notes, versions, tags, properties, attachments and daily entries.
    await tx.delete(folders).where(eq(folders.id, folder.id));
  }

  const removableItemIds = [...new Set([...folderIds, ...noteIds])];
  if (removableItemIds.length > 0) {
    await tx
      .delete(trashItems)
      .where(
        and(
          eq(trashItems.workspaceId, ctx.workspaceId),
          inArray(trashItems.itemId, removableItemIds),
        ),
      );
  }
  await tx.delete(trashItems).where(eq(trashItems.id, item.id));
  return { storageKeys, deleted: true };
}

async function removeStoredFiles(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const storage = getStorage();
  await Promise.allSettled(keys.map((key) => storage.delete(key)));
}

/** Permanently deletes the trashed item and everything inside it. */
export async function permanentDeleteTrashItem(ctx: RoleContext, trashId: string): Promise<void> {
  const result = await db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(trashItems)
      .where(and(eq(trashItems.id, trashId), eq(trashItems.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!item) throw new AppError('TRASH_ITEM_NOT_FOUND', 'Trash item not found', 404);
    return permanentlyDeleteRow(tx, ctx, item);
  });
  await removeStoredFiles(result.storageKeys);
}

export async function emptyTrash(ctx: RoleContext): Promise<{ deleted: number }> {
  const rows = await db
    .select({ id: trashItems.id })
    .from(trashItems)
    .where(eq(trashItems.workspaceId, ctx.workspaceId))
    .orderBy(desc(trashItems.deletedAt));

  let deleted = 0;
  let keysToRemove: string[] = [];
  for (const row of rows) {
    try {
      const result = await db.transaction(async (tx) => {
        const [item] = await tx
          .select()
          .from(trashItems)
          .where(and(eq(trashItems.id, row.id), eq(trashItems.workspaceId, ctx.workspaceId)))
          .limit(1);
        if (!item) return null;
        return permanentlyDeleteRow(tx, ctx, item);
      });
      if (result) {
        deleted += 1;
        keysToRemove = [...keysToRemove, ...result.storageKeys];
      }
    } catch (error) {
      console.error('[trash] Failed to delete trash item', row.id, error);
      throw error;
    }
  }
  await removeStoredFiles(keysToRemove);
  return { deleted };
}


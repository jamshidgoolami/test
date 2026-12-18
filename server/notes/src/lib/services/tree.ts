import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db';
import { folders, notes } from '../db/schema';
import { AppError } from '../errors';
import { getSubtreeFolderIds, requireActiveFolder, requireActiveNote, type DbLike } from './shared';
import type { RoleContext } from '../types';

export type MoveInput =
  | { itemType: 'folder' | 'note'; itemId: string; mode: 'inside'; targetId: string }
  | {
      itemType: 'folder' | 'note';
      itemId: string;
      mode: 'before' | 'after';
      targetType: 'folder' | 'note';
      targetId: string;
    }
  | { itemType: 'folder'; itemId: string; mode: 'root' };

interface Sibling {
  type: 'folder' | 'note';
  id: string;
  sortOrder: number;
  createdAt: Date;
}

async function loadTarget(
  client: DbLike,
  ctx: RoleContext,
  targetType: 'folder' | 'note',
  targetId: string,
) {
  if (targetType === 'folder') {
    const row = await requireActiveFolder(client, ctx.workspaceId, targetId);
    return { type: 'folder' as const, id: row.id, parentId: row.parentId };
  }
  const row = await requireActiveNote(client, ctx.workspaceId, targetId);
  return { type: 'note' as const, id: row.id, parentId: row.folderId };
}

async function listSiblings(
  client: DbLike,
  workspaceId: string,
  parentId: string | null,
): Promise<Sibling[]> {
  const folderRows = await client
    .select({ id: folders.id, sortOrder: folders.sortOrder, createdAt: folders.createdAt })
    .from(folders)
    .where(
      and(
        eq(folders.workspaceId, workspaceId),
        isNull(folders.deletedAt),
        parentId ? eq(folders.parentId, parentId) : isNull(folders.parentId),
      ),
    );
  const noteRows = parentId
    ? await client
        .select({ id: notes.id, sortOrder: notes.sortOrder, createdAt: notes.createdAt })
        .from(notes)
        .where(and(eq(notes.workspaceId, workspaceId), isNull(notes.deletedAt), eq(notes.folderId, parentId)))
    : [];

  return [
    ...folderRows.map((row) => ({ type: 'folder' as const, ...row })),
    ...noteRows.map((row) => ({ type: 'note' as const, ...row })),
  ].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const time = a.createdAt.getTime() - b.createdAt.getTime();
    if (time !== 0) return time;
    return `${a.type}:${a.id}`.localeCompare(`${b.type}:${b.id}`);
  });
}

/**
 * Moves a folder or a note in the tree and normalises sibling sort orders.
 * Notes must always stay inside a folder. Cycles are rejected on the server.
 */
export async function moveNode(ctx: RoleContext, input: MoveInput): Promise<{ ok: true }> {
  return db.transaction(async (tx) => {
    let destinationParentId: string | null = null;
    let placement: { kind: 'end' } | { kind: 'before' | 'after'; targetType: 'folder' | 'note'; targetId: string } = {
      kind: 'end',
    };

    const extraDescendants =
      input.itemType === 'folder'
        ? await getSubtreeFolderIds(tx, ctx.workspaceId, input.itemId)
        : [];

    if (input.itemType === 'folder') {
      await requireActiveFolder(tx, ctx.workspaceId, input.itemId);
    } else {
      await requireActiveNote(tx, ctx.workspaceId, input.itemId);
    }

    if (input.mode === 'root') {
      if (input.itemType !== 'folder') {
        throw new AppError('NOTE_REQUIRES_FOLDER', 'A note must stay inside a folder', 400);
      }
      destinationParentId = null;
      placement = { kind: 'end' };
    } else if (input.mode === 'inside') {
      const target = await requireActiveFolder(tx, ctx.workspaceId, input.targetId);
      if (input.itemType === 'folder' && extraDescendants.includes(target.id)) {
        throw new AppError('CYCLE', 'A folder cannot be moved into itself or its descendant', 409);
      }
      destinationParentId = target.id;
      placement = { kind: 'end' };
    } else {
      if (input.targetType === input.itemType && input.targetId === input.itemId) {
        throw new AppError('INVALID_MOVE', 'An item cannot be positioned relative to itself', 400);
      }
      const target = await loadTarget(tx, ctx, input.targetType, input.targetId);
      if (input.itemType === 'folder' && target.parentId && extraDescendants.includes(target.parentId)) {
        throw new AppError('CYCLE', 'A folder cannot be moved into itself or its descendant', 409);
      }
      if (input.itemType === 'note' && !target.parentId) {
        throw new AppError('NOTE_REQUIRES_FOLDER', 'A note must stay inside a folder', 400);
      }
      destinationParentId = target.parentId;
      placement = { kind: input.mode, targetType: input.targetType, targetId: target.id };
    }

    const siblings = (await listSiblings(tx, ctx.workspaceId, destinationParentId)).filter(
      (item) => !(item.type === input.itemType && item.id === input.itemId),
    );

    let insertIndex = siblings.length;
    if (placement.kind !== 'end') {
      const targetIndex = siblings.findIndex(
        (item) => item.type === placement.targetType && item.id === placement.targetId,
      );
      if (targetIndex < 0) {
        throw new AppError('INVALID_MOVE', 'Move target was not found among siblings', 400);
      }
      insertIndex = placement.kind === 'before' ? targetIndex : targetIndex + 1;
    }

    const originalItem = await (input.itemType === 'folder'
      ? tx
          .select({ createdAt: folders.createdAt })
          .from(folders)
          .where(eq(folders.id, input.itemId))
          .then((rows) => rows[0])
      : tx
          .select({ createdAt: notes.createdAt })
          .from(notes)
          .where(eq(notes.id, input.itemId))
          .then((rows) => rows[0]));

    const ordered: Sibling[] = [
      ...siblings.slice(0, insertIndex),
      {
        type: input.itemType,
        id: input.itemId,
        sortOrder: 0,
        createdAt: originalItem?.createdAt ?? new Date(),
      },
      ...siblings.slice(insertIndex),
    ];

    const now = new Date();
    for (let index = 0; index < ordered.length; index += 1) {
      const entry = ordered[index];
      const nextOrder = (index + 1) * 1000;
      const isMovedItem = entry.type === input.itemType && entry.id === input.itemId;

      if (entry.type === 'folder') {
        if (isMovedItem) {
          await tx
            .update(folders)
            .set({ parentId: destinationParentId, sortOrder: nextOrder, updatedAt: now })
            .where(eq(folders.id, entry.id));
        } else if (entry.sortOrder !== nextOrder) {
          await tx.update(folders).set({ sortOrder: nextOrder }).where(eq(folders.id, entry.id));
        }
      } else {
        if (isMovedItem) {
          if (!destinationParentId) {
            throw new AppError('NOTE_REQUIRES_FOLDER', 'A note must stay inside a folder', 400);
          }
          await tx
            .update(notes)
            .set({ folderId: destinationParentId, sortOrder: nextOrder })
            .where(eq(notes.id, entry.id));
        } else if (entry.sortOrder !== nextOrder) {
          await tx.update(notes).set({ sortOrder: nextOrder }).where(eq(notes.id, entry.id));
        }
      }
    }

    return { ok: true as const };
  });
}

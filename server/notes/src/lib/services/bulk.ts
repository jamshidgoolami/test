import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db';
import { noteTags, notes, tags, trashItems } from '../db/schema';
import { AppError } from '../errors';
import { assignProperty, setPropertyValue } from './properties';
import { requireActiveFolder } from './shared';
import type { RoleContext } from '../types';

export type BulkActionInput =
  | { type: 'move'; folderId: string }
  | { type: 'addTags'; tagIds: string[] }
  | { type: 'removeTags'; tagIds: string[] }
  | { type: 'delete' }
  | { type: 'favorite'; value: boolean }
  | { type: 'pin'; value: boolean }
  | { type: 'setProperty'; definitionId: string; value: unknown };

export async function runBulkAction(
  ctx: RoleContext,
  noteIds: string[],
  action: BulkActionInput,
): Promise<{ affected: number }> {
  const ids = [...new Set(noteIds)];
  if (ids.length === 0) throw new AppError('VALIDATION_ERROR', 'No notes selected', 422);
  if (ids.length > 500) throw new AppError('VALIDATION_ERROR', 'Too many notes selected', 422);

  if (action.type === 'setProperty') {
    let affected = 0;
    for (const noteId of ids) {
      await assignProperty(ctx, noteId, action.definitionId);
      await setPropertyValue(ctx, noteId, action.definitionId, action.value);
      affected += 1;
    }
    return { affected };
  }

  return db.transaction(async (tx) => {
    const activeNotes = await tx
      .select({ id: notes.id, title: notes.title, folderId: notes.folderId })
      .from(notes)
      .where(
        and(
          inArray(notes.id, ids),
          eq(notes.workspaceId, ctx.workspaceId),
          isNull(notes.deletedAt),
        ),
      );
    if (activeNotes.length === 0) return { affected: 0 };
    const activeIds = activeNotes.map((note) => note.id);

    if (action.type === 'move') {
      const folder = await requireActiveFolder(tx, ctx.workspaceId, action.folderId);
      const [lastRow] = await tx
        .select({ sortOrder: notes.sortOrder })
        .from(notes)
        .where(
          and(
            eq(notes.workspaceId, ctx.workspaceId),
            eq(notes.folderId, folder.id),
            isNull(notes.deletedAt),
          ),
        )
        .orderBy(desc(notes.sortOrder))
        .limit(1);
      let sortOrder = (lastRow?.sortOrder ?? 0) + 1000;
      for (const note of activeNotes) {
        await tx
          .update(notes)
          .set({ folderId: folder.id, sortOrder, updatedAt: new Date(), updatedById: ctx.userId })
          .where(eq(notes.id, note.id));
        sortOrder += 1000;
      }
      return { affected: activeNotes.length };
    }

    if (action.type === 'delete') {
      const now = new Date();
      await tx
        .update(notes)
        .set({ deletedAt: now })
        .where(inArray(notes.id, activeIds));
      await tx
        .insert(trashItems)
        .values(
          activeNotes.map((note) => ({
            workspaceId: ctx.workspaceId,
            itemType: 'note' as const,
            itemId: note.id,
            name: note.title,
            originalParentId: note.folderId,
            deletedById: ctx.userId,
            deletedAt: now,
          })),
        )
        .onConflictDoNothing();
      return { affected: activeIds.length };
    }

    if (action.type === 'addTags' || action.type === 'removeTags') {
      const tagIds = [...new Set(action.tagIds)];
      if (tagIds.length === 0) return { affected: 0 };
      const found = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.workspaceId, ctx.workspaceId), inArray(tags.id, tagIds)));
      if (found.length !== tagIds.length) {
        throw new AppError('TAG_NOT_FOUND', 'Tag not found', 404);
      }
      if (action.type === 'addTags') {
        await tx
          .insert(noteTags)
          .values(
            activeIds.flatMap((noteId) => tagIds.map((tagId) => ({ noteId, tagId }))),
          )
          .onConflictDoNothing();
      } else {
        await tx
          .delete(noteTags)
          .where(and(inArray(noteTags.noteId, activeIds), inArray(noteTags.tagId, tagIds)));
      }
      return { affected: activeIds.length };
    }

    if (action.type === 'favorite' || action.type === 'pin') {
      await tx
        .update(notes)
        .set(
          action.type === 'favorite'
            ? { favorite: action.value, updatedAt: new Date() }
            : { pinned: action.value, updatedAt: new Date() },
        )
        .where(inArray(notes.id, activeIds));
      return { affected: activeIds.length };
    }

    return { affected: 0 };
  });
}

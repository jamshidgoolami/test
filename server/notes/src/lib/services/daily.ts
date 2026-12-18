import { and, asc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../db';
import { dailyNotes, noteTemplates, notes, trashItems } from '../db/schema';
import { AppError } from '../errors';
import { buildNoteDetail, createNoteRecord } from './notes';
import { ensureDailyFolder, formatDailyTitle } from './shared';
import type { DailyEnsureResultDTO, DailyEntryDTO, RoleContext } from '../types';

/**
 * Returns the daily note for a Gregorian calendar date (YYYY-MM-DD).
 * - If it exists and is active: returns it.
 * - If it is in the trash: restores it (the one-note-per-date constraint is preserved).
 * - Otherwise: creates it automatically in the Daily Notes folder.
 */
export async function ensureDailyNote(ctx: RoleContext, date: string): Promise<DailyEnsureResultDTO> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new AppError('INVALID_DATE', 'Date must use YYYY-MM-DD format', 422);
  }
  return db.transaction(async (tx) => {
    // Serialise concurrent "open daily note" requests for the same workspace + date.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`daily:${ctx.workspaceId}:${date}`})::bigint)`);

    const [existing] = await tx
      .select({ daily: dailyNotes, note: notes })
      .from(dailyNotes)
      .innerJoin(notes, eq(notes.id, dailyNotes.noteId))
      .where(and(eq(dailyNotes.workspaceId, ctx.workspaceId), eq(dailyNotes.date, date)))
      .limit(1);

    if (existing) {
      if (!existing.note.deletedAt) {
        return {
          note: await buildNoteDetail(tx, ctx, existing.note),
          created: false,
          restored: false,
        };
      }
      const dailyFolder = await ensureDailyFolder(tx, ctx.workspaceId, ctx.locale);
      const [restored] = await tx
        .update(notes)
        .set({ deletedAt: null, folderId: dailyFolder.id })
        .where(eq(notes.id, existing.note.id))
        .returning();
      await tx.delete(trashItems).where(eq(trashItems.itemId, existing.note.id));
      return {
        note: await buildNoteDetail(tx, ctx, restored),
        created: false,
        restored: true,
      };
    }

    const dailyFolder = await ensureDailyFolder(tx, ctx.workspaceId, ctx.locale);
    const title = formatDailyTitle(date, ctx.locale, ctx.calendar);
    const [template] = await tx
      .select({ id: noteTemplates.id })
      .from(noteTemplates)
      .where(and(eq(noteTemplates.workspaceId, ctx.workspaceId), eq(noteTemplates.isDailyDefault, true)))
      .limit(1);
    const note = await createNoteRecord(tx, ctx, {
      folderId: dailyFolder.id,
      title,
      templateId: template?.id ?? null,
    });
    await tx.insert(dailyNotes).values({ workspaceId: ctx.workspaceId, noteId: note.id, date });
    return {
      note: await buildNoteDetail(tx, ctx, note),
      created: true,
      restored: false,
    };
  });
}

/** Lists active daily notes whose Gregorian date is within [from, to]. */
export async function listDailyRange(
  ctx: RoleContext,
  from: string,
  to: string,
): Promise<DailyEntryDTO[]> {
  const rows = await db
    .select({ date: dailyNotes.date, noteId: notes.id, title: notes.title })
    .from(dailyNotes)
    .innerJoin(notes, eq(notes.id, dailyNotes.noteId))
    .where(
      and(
        eq(dailyNotes.workspaceId, ctx.workspaceId),
        gte(dailyNotes.date, from),
        lte(dailyNotes.date, to),
        isNull(notes.deletedAt),
      ),
    )
    .orderBy(asc(dailyNotes.date));
  return rows;
}

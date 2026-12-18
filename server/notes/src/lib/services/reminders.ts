import { and, eq, isNull, lte } from 'drizzle-orm';
import { db } from '../db';
import { noteProperties, notes, propertyDefinitions } from '../db/schema';
import { iso } from './shared';
import type { ReminderDTO, RoleContext } from '../types';

function todayString(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Returns due note reminders plus date properties whose value is today or earlier.
 * Dismissal is handled by the client (stored per day) so no extra write is needed.
 */
export async function listDueReminders(ctx: RoleContext): Promise<ReminderDTO[]> {
  const now = new Date();
  const today = todayString();
  const [noteRows, propRows] = await Promise.all([
    db
      .select({ id: notes.id, title: notes.title, remindAt: notes.remindAt })
      .from(notes)
      .where(
        and(
          eq(notes.workspaceId, ctx.workspaceId),
          isNull(notes.deletedAt),
          lte(notes.remindAt, now),
        ),
      )
      .limit(100),
    db
      .select({
        noteId: notes.id,
        title: notes.title,
        value: noteProperties.value,
        name: propertyDefinitions.name,
        definitionId: propertyDefinitions.id,
      })
      .from(noteProperties)
      .innerJoin(notes, eq(notes.id, noteProperties.noteId))
      .innerJoin(propertyDefinitions, eq(propertyDefinitions.id, noteProperties.definitionId))
      .where(
        and(
          eq(notes.workspaceId, ctx.workspaceId),
          eq(propertyDefinitions.workspaceId, ctx.workspaceId),
          eq(propertyDefinitions.type, 'date'),
          isNull(notes.deletedAt),
        ),
      )
      .limit(2000),
  ]);

  const reminders: ReminderDTO[] = [];
  const seen = new Set<string>();
  for (const row of noteRows) {
    if (!row.remindAt) continue;
    reminders.push({
      noteId: row.id,
      title: row.title,
      kind: 'note',
      label: '',
      dueAt: iso(row.remindAt),
    });
    seen.add(`note:${row.id}`);
  }
  for (const row of propRows) {
    if (typeof row.value !== 'string') continue;
    const value = row.value.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) continue;
    const key = `prop:${row.noteId}:${row.definitionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    reminders.push({
      noteId: row.noteId,
      title: row.title,
      kind: 'property',
      label: `${row.name}: ${value}`,
      dueAt: null,
    });
  }
  return reminders;
}

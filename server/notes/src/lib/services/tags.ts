import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { noteTags, tags } from '../db/schema';
import { AppError } from '../errors';
import { pickTagColor, requireActiveNote, tagDto } from './shared';
import type { RoleContext, TagDTO } from '../types';

function isUniqueViolation(error: unknown): boolean {
  return Boolean((error as { code?: string })?.code === '23505');
}

export async function listTags(ctx: RoleContext): Promise<TagDTO[]> {
  const rows = await db
    .select({
      tag: tags,
      noteCount: sql<number>`(
        select count(*)::int from note_tags nt
        join notes n on n.id = nt.note_id
        where nt.tag_id = ${tags.id} and n.deleted_at is null
      )`,
    })
    .from(tags)
    .where(eq(tags.workspaceId, ctx.workspaceId))
    .orderBy(tags.name);
  return rows.map((row) => tagDto(row.tag, Number(row.noteCount)));
}

async function assertNameAvailable(ctx: RoleContext, name: string, excludeId?: string) {
  const rows = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.workspaceId, ctx.workspaceId), sql`lower(${tags.name}) = lower(${name})`));
  const clash = rows.find((row) => row.id !== excludeId);
  if (clash) throw new AppError('TAG_EXISTS', 'A tag with this name already exists', 409);
}

export async function createTag(
  ctx: RoleContext,
  input: { name: string; color?: string },
): Promise<TagDTO> {
  const name = input.name.trim();
  if (!name) throw new AppError('VALIDATION_ERROR', 'Tag name is required', 422);
  await assertNameAvailable(ctx, name);
  const existing = await db.select({ id: tags.id }).from(tags).where(eq(tags.workspaceId, ctx.workspaceId));
  try {
    const [row] = await db
      .insert(tags)
      .values({
        workspaceId: ctx.workspaceId,
        name,
        color: input.color || pickTagColor(existing.length),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return tagDto(row, 0);
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError('TAG_EXISTS', 'A tag with this name already exists', 409);
    throw error;
  }
}

export async function updateTag(
  ctx: RoleContext,
  tagId: string,
  input: { name?: string; color?: string },
): Promise<TagDTO> {
  const [existing] = await db
    .select()
    .from(tags)
    .where(and(eq(tags.id, tagId), eq(tags.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!existing) throw new AppError('TAG_NOT_FOUND', 'Tag not found', 404);
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new AppError('VALIDATION_ERROR', 'Tag name is required', 422);
    await assertNameAvailable(ctx, name, tagId);
  }
  try {
    const [row] = await db
      .update(tags)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        updatedAt: new Date(),
      })
      .where(eq(tags.id, tagId))
      .returning();
    const count = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(noteTags)
      .where(eq(noteTags.tagId, tagId));
    return tagDto(row, Number(count[0]?.count ?? 0));
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError('TAG_EXISTS', 'A tag with this name already exists', 409);
    throw error;
  }
}

export async function deleteTag(ctx: RoleContext, tagId: string): Promise<void> {
  const deleted = await db
    .delete(tags)
    .where(and(eq(tags.id, tagId), eq(tags.workspaceId, ctx.workspaceId)))
    .returning({ id: tags.id });
  if (deleted.length === 0) throw new AppError('TAG_NOT_FOUND', 'Tag not found', 404);
}

export async function setNoteTags(
  ctx: RoleContext,
  noteId: string,
  tagIds: string[],
): Promise<TagDTO[]> {
  const uniqueIds = [...new Set(tagIds)];
  return db.transaction(async (tx) => {
    await requireActiveNote(tx, ctx.workspaceId, noteId);
    if (uniqueIds.length > 0) {
      const found = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.workspaceId, ctx.workspaceId), inArray(tags.id, uniqueIds)));
      if (found.length !== uniqueIds.length) {
        throw new AppError('TAG_NOT_FOUND', 'One or more tags were not found', 404);
      }
    }
    await tx.delete(noteTags).where(eq(noteTags.noteId, noteId));
    if (uniqueIds.length > 0) {
      await tx.insert(noteTags).values(uniqueIds.map((tagId) => ({ noteId, tagId })));
    }
    const rows = await tx
      .select({ tag: tags })
      .from(noteTags)
      .innerJoin(tags, eq(tags.id, noteTags.tagId))
      .where(eq(noteTags.noteId, noteId))
      .orderBy(tags.name);
    return rows.map((row) => tagDto(row.tag));
  });
}

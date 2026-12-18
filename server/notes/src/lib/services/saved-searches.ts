import { and, asc, eq } from 'drizzle-orm';
import { db } from '../db';
import { savedSearches, type SavedSearchRow } from '../db/schema';
import { AppError } from '../errors';
import { iso } from './shared';
import type { RoleContext, SavedSearchDTO, SearchParamsDTO } from '../types';

function dto(row: SavedSearchRow): SavedSearchDTO {
  const params = (row.params ?? {}) as Partial<SearchParamsDTO>;
  return {
    id: row.id,
    name: row.name,
    params: {
      q: typeof params.q === 'string' ? params.q : '',
      folderId: params.folderId ?? null,
      includeSubfolders: params.includeSubfolders !== false,
      tagId: params.tagId ?? null,
      favorite: Boolean(params.favorite),
      hasAttachment: Boolean(params.hasAttachment),
      updatedFrom: params.updatedFrom,
      updatedTo: params.updatedTo,
      sort: params.sort ?? 'relevance',
      limit: params.limit ?? 60,
    },
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function listSavedSearches(ctx: RoleContext): Promise<SavedSearchDTO[]> {
  const rows = await db
    .select()
    .from(savedSearches)
    .where(
      and(
        eq(savedSearches.workspaceId, ctx.workspaceId),
        eq(savedSearches.userId, ctx.userId),
      ),
    )
    .orderBy(asc(savedSearches.name));
  return rows.map(dto);
}

export async function saveSearch(
  ctx: RoleContext,
  input: { name: string; params: SearchParamsDTO },
): Promise<SavedSearchDTO> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new AppError('VALIDATION_ERROR', 'Search name is required', 422);
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(savedSearches)
      .where(
        and(
          eq(savedSearches.workspaceId, ctx.workspaceId),
          eq(savedSearches.userId, ctx.userId),
          eq(savedSearches.name, name),
        ),
      )
      .limit(1);
    if (existing) {
      const [row] = await tx
        .update(savedSearches)
        .set({ params: input.params as unknown as Record<string, unknown>, updatedAt: new Date() })
        .where(eq(savedSearches.id, existing.id))
        .returning();
      return dto(row);
    }
    const [row] = await tx
      .insert(savedSearches)
      .values({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        name,
        params: input.params as unknown as Record<string, unknown>,
      })
      .returning();
    return dto(row);
  });
}

export async function deleteSavedSearch(ctx: RoleContext, id: string): Promise<void> {
  const deleted = await db
    .delete(savedSearches)
    .where(
      and(
        eq(savedSearches.id, id),
        eq(savedSearches.workspaceId, ctx.workspaceId),
        eq(savedSearches.userId, ctx.userId),
      ),
    )
    .returning({ id: savedSearches.id });
  if (deleted.length === 0) throw new AppError('NOT_FOUND', 'Saved search not found', 404);
}

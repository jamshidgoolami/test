import { and, asc, desc, eq, exists, gte, ilike, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '../db';
import {
  attachments,
  dailyNotes,
  folders,
  noteLinks,
  noteProperties,
  noteTemplates,
  notes,
  noteTags,
  noteVersions,
  propertyDefinitions,
  tags,
  trashItems,
  userSettings,
  type NoteRow,
} from '../db/schema';
import { AppError } from '../errors';
import {
  collectInternalLinkLabels,
  enrichInternalLinks,
  enrichInternalLinksHtml,
  extractInternalNoteIds,
  htmlToMarkdown,
  type InternalLinkTarget,
} from '../markdown/convert';
import { normalizeNoteContent, sanitizeTiptapDoc } from '../markdown/server';
import { getStorage, storageKeyFor } from '../storage';
import {
  attachmentDto,
  copySuffix,
  ensureInboxFolder,
  getSubtreeFolderIds,
  iso,
  nextSortOrder,
  requireActiveFolder,
  requireActiveNote,
  tagDto,
  untitled,
  type DbLike,
} from './shared';
import type {
  AttachmentDTO,
  BacklinkDTO,
  LinkStateDTO,
  NoteDetailDTO,
  NotePropertyDTO,
  NoteSearchResultDTO,
  NoteSummaryDTO,
  NoteVersionDTO,
  NoteVersionDetailDTO,
  RoleContext,
  TiptapDoc,
} from '../types';

/* -------------------------------------------------------------------------- */
/*                              Internal helpers                             */
/* -------------------------------------------------------------------------- */

async function syncNoteLinks(
  client: DbLike,
  workspaceId: string,
  sourceNoteId: string,
  doc: unknown,
): Promise<void> {
  await client.delete(noteLinks).where(eq(noteLinks.sourceNoteId, sourceNoteId));
  const ids = extractInternalNoteIds(doc);
  if (ids.length === 0) return;
  const targets = await client
    .select({ id: notes.id })
    .from(notes)
    .where(and(eq(notes.workspaceId, workspaceId), inArray(notes.id, ids)));
  if (targets.length === 0) return;
  await client
    .insert(noteLinks)
    .values(targets.map((target) => ({ sourceNoteId, targetNoteId: target.id })))
    .onConflictDoNothing();
}

async function enrichDocument(
  client: DbLike,
  ctx: RoleContext,
  doc: TiptapDoc,
): Promise<{ contentJson: TiptapDoc; links: LinkStateDTO[] }> {
  const ids = extractInternalNoteIds(doc);
  const targets = new Map<string, InternalLinkTarget>();
  if (ids.length > 0) {
    const rows = await client
      .select({ id: notes.id, title: notes.title, deletedAt: notes.deletedAt })
      .from(notes)
      .where(and(eq(notes.workspaceId, ctx.workspaceId), inArray(notes.id, ids)));
    for (const row of rows) {
      targets.set(row.id, { id: row.id, title: row.title, deleted: Boolean(row.deletedAt) });
    }
  }
  return {
    contentJson: enrichInternalLinks(doc, targets, ctx.locale),
    links: ids.map((noteId) => {
      const target = targets.get(noteId);
      return {
        noteId,
        title: target?.title ?? '',
        missing: !target || target.deleted,
        deleted: Boolean(target?.deleted),
      };
    }),
  };
}

export async function buildNoteDetail(client: DbLike, ctx: RoleContext, row: NoteRow): Promise<NoteDetailDTO> {
  const { contentJson, links } = await enrichDocument(client, ctx, sanitizeTiptapDoc(row.contentJson) as TiptapDoc);
  const contentHtml = enrichInternalLinksHtml(row.contentHtml, collectInternalLinkLabels(contentJson));
  const contentMarkdown = contentHtml === row.contentHtml ? row.contentMarkdown : htmlToMarkdown(contentHtml);

  const tagRows = await client
    .select({ tag: tags })
    .from(noteTags)
    .innerJoin(tags, eq(tags.id, noteTags.tagId))
    .where(eq(noteTags.noteId, row.id))
    .orderBy(tags.name);

  const propRows = await client
    .select({ property: noteProperties, definition: propertyDefinitions })
    .from(noteProperties)
    .innerJoin(propertyDefinitions, eq(propertyDefinitions.id, noteProperties.definitionId))
    .where(eq(noteProperties.noteId, row.id))
    .orderBy(asc(propertyDefinitions.createdAt));

  const attachmentRows = await client
    .select()
    .from(attachments)
    .where(eq(attachments.noteId, row.id))
    .orderBy(asc(attachments.createdAt));

  const dailyRows = await client
    .select({ date: dailyNotes.date })
    .from(dailyNotes)
    .where(eq(dailyNotes.noteId, row.id))
    .limit(1);

  const properties: NotePropertyDTO[] = propRows.map(({ property, definition }) => ({
    id: property.id,
    definitionId: definition.id,
    name: definition.name,
    type: definition.type,
    options: definition.options,
    value: property.value ?? null,
  }));

  return {
    id: row.id,
    folderId: row.folderId,
    title: row.title,
    contentJson,
    contentHtml,
    contentMarkdown,
    pinned: row.pinned,
    favorite: row.favorite,
    icon: row.icon ?? null,
    coverUrl: row.coverUrl ?? null,
    remindAt: row.remindAt ? iso(row.remindAt) : null,
    sortOrder: row.sortOrder,
    version: row.version,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    dailyDate: dailyRows[0]?.date ?? null,
    tags: tagRows.map(({ tag }) => tagDto(tag)),
    properties,
    attachments: attachmentRows.map(attachmentDto),
    links,
  };
}

export async function createNoteRecord(
  client: DbLike,
  ctx: RoleContext,
  input: { folderId?: string | null; title?: string; templateId?: string | null },
): Promise<NoteRow> {
  const folder = input.folderId
    ? await requireActiveFolder(client, ctx.workspaceId, input.folderId)
    : await ensureInboxFolder(client, ctx.workspaceId, ctx.locale);
  const sortOrder = await nextSortOrder(client, ctx.workspaceId, folder.id);
  const title = (input.title ?? '').trim().slice(0, 300) || untitled(ctx.locale);
  let contentJson: TiptapDoc = { type: 'doc', content: [{ type: 'paragraph' }] };
  let contentHtml = '';
  let contentMarkdown = '';
  if (input.templateId) {
    const [template] = await client
      .select()
      .from(noteTemplates)
      .where(and(eq(noteTemplates.id, input.templateId), eq(noteTemplates.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!template) throw new AppError('TEMPLATE_NOT_FOUND', 'Template not found', 404);
    contentJson = sanitizeTiptapDoc(template.contentJson) as TiptapDoc;
    const normalized = normalizeNoteContent(template.contentHtml ?? '');
    contentHtml = normalized.contentHtml;
    contentMarkdown = normalized.contentMarkdown;
    if (!template.contentHtml && template.contentJson) {
      // Fallback for templates saved with JSON only.
      contentMarkdown = template.contentMarkdown ?? '';
    }
  }
  const [row] = await client
    .insert(notes)
    .values({
      workspaceId: ctx.workspaceId,
      folderId: folder.id,
      title,
      contentJson,
      contentHtml,
      contentMarkdown,
      sortOrder,
      version: 1,
      createdById: ctx.userId,
      updatedById: ctx.userId,
    })
    .returning();
  await client.insert(noteVersions).values({
    noteId: row.id,
    version: 1,
    title,
    contentJson,
    contentHtml,
    contentMarkdown,
    changeType: 'create',
    createdById: ctx.userId,
  });
  if (extractInternalNoteIds(contentJson).length > 0) {
    await syncNoteLinks(client, ctx.workspaceId, row.id, contentJson);
  }
  return row;
}

/* -------------------------------------------------------------------------- */
/*                                Note CRUD                                   */
/* -------------------------------------------------------------------------- */

export async function createNote(
  ctx: RoleContext,
  input: { folderId?: string | null; title?: string; templateId?: string | null },
): Promise<NoteDetailDTO> {
  return db.transaction(async (tx) => {
    const row = await createNoteRecord(tx, ctx, input);
    return buildNoteDetail(tx, ctx, row);
  });
}

export async function getNote(ctx: RoleContext, noteId: string): Promise<NoteDetailDTO> {
  const row = await requireActiveNote(db, ctx.workspaceId, noteId);
  return buildNoteDetail(db, ctx, row);
}

/**
 * Applies the user's version retention policy after a new version is written.
 * count = keep only the newest N versions (0 = unlimited)
 * days  = drop versions older than N days (0 = unlimited)
 * The newest version is never removed.
 */
async function pruneVersions(
  client: DbLike,
  ctx: RoleContext,
  noteId: string,
  keepVersion: number,
): Promise<void> {
  const [settings] = await client
    .select({
      count: userSettings.versionRetentionCount,
      days: userSettings.versionRetentionDays,
    })
    .from(userSettings)
    .where(eq(userSettings.userId, ctx.userId))
    .limit(1);
  const keepCount = settings?.count ?? 50;
  const keepDays = settings?.days ?? 0;
  if (keepCount <= 0 && keepDays <= 0) return;

  const rows = await client
    .select({ id: noteVersions.id, version: noteVersions.version, createdAt: noteVersions.createdAt })
    .from(noteVersions)
    .where(eq(noteVersions.noteId, noteId))
    .orderBy(desc(noteVersions.version));
  const cutoff = keepDays > 0 ? new Date(Date.now() - keepDays * 86_400_000) : null;
  const removeIds = rows
    .filter((row, index) => {
      if (row.version === keepVersion) return false;
      if (keepCount > 0 && index >= keepCount) return true;
      if (cutoff && row.createdAt.getTime() < cutoff.getTime()) return true;
      return false;
    })
    .map((row) => row.id);
  if (removeIds.length > 0) {
    await client.delete(noteVersions).where(inArray(noteVersions.id, removeIds));
  }
}

/** Stable JSON for deep comparisons (PostgreSQL jsonb does not preserve key order). */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

export interface SaveNoteInput {
  title: string;
  contentJson: Record<string, unknown>;
  contentHtml: string;
  baseVersion: number;
  force?: boolean;
  saveType?: 'manual' | 'autosave';
}

export async function saveNote(ctx: RoleContext, noteId: string, input: SaveNoteInput): Promise<NoteDetailDTO> {
  const normalized = normalizeNoteContent(input.contentHtml);
  const title = input.title.trim().slice(0, 300) || untitled(ctx.locale);
  const contentJson = sanitizeTiptapDoc(input.contentJson) as TiptapDoc;

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(notes)
      .where(and(eq(notes.id, noteId), eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt)))
      .for('update');
    if (!current) throw new AppError('NOTE_NOT_FOUND', 'Note not found', 404);

    if (!input.force && input.baseVersion !== current.version) {
      const latest = await buildNoteDetail(tx, ctx, current);
      throw new AppError(
        'VERSION_CONFLICT',
        'This note was changed in another tab or session',
        409,
        { note: latest },
      );
    }

    // Avoid redundant version rows when nothing actually changed (for example an
    // autosave that fires after formatting settled back to the saved state).
    const unchanged =
      title === current.title &&
      normalized.contentHtml === current.contentHtml &&
      normalized.contentMarkdown === current.contentMarkdown &&
      stableStringify(contentJson) === stableStringify(current.contentJson);
    if (unchanged && input.baseVersion === current.version) {
      return buildNoteDetail(tx, ctx, current);
    }

    const newVersion = current.version + 1;
    const changeType =
      input.force && input.baseVersion !== current.version
        ? 'overwrite'
        : input.saveType === 'manual'
          ? 'manual'
          : 'autosave';
    const now = new Date();

    const [updated] = await tx
      .update(notes)
      .set({
        title,
        contentJson,
        contentHtml: normalized.contentHtml,
        contentMarkdown: normalized.contentMarkdown,
        version: newVersion,
        updatedAt: now,
        updatedById: ctx.userId,
      })
      .where(eq(notes.id, noteId))
      .returning();

    await tx.insert(noteVersions).values({
      noteId,
      version: newVersion,
      title,
      contentJson,
      contentHtml: normalized.contentHtml,
      contentMarkdown: normalized.contentMarkdown,
      changeType,
      createdById: ctx.userId,
    });

    await syncNoteLinks(tx, ctx.workspaceId, noteId, contentJson);
    await pruneVersions(tx, ctx, noteId, newVersion);
    return buildNoteDetail(tx, ctx, updated);
  });
}

/** Renames a note without touching its content (used by Bases inline editing). */
export async function updateNoteTitle(
  ctx: RoleContext,
  noteId: string,
  input: { title: string; baseVersion?: number },
): Promise<NoteDetailDTO> {
  const title = input.title.trim().slice(0, 300) || untitled(ctx.locale);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(notes)
      .where(and(eq(notes.id, noteId), eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt)))
      .for('update');
    if (!current) throw new AppError('NOTE_NOT_FOUND', 'Note not found', 404);
    if (input.baseVersion !== undefined && input.baseVersion !== current.version) {
      const latest = await buildNoteDetail(tx, ctx, current);
      throw new AppError('VERSION_CONFLICT', 'This note was changed in another tab or session', 409, {
        note: latest,
      });
    }
    if (title === current.title) return buildNoteDetail(tx, ctx, current);

    const newVersion = current.version + 1;
    const [updated] = await tx
      .update(notes)
      .set({ title, version: newVersion, updatedAt: new Date(), updatedById: ctx.userId })
      .where(eq(notes.id, noteId))
      .returning();
    await tx.insert(noteVersions).values({
      noteId,
      version: newVersion,
      title,
      contentJson: current.contentJson,
      contentHtml: current.contentHtml,
      contentMarkdown: current.contentMarkdown,
      changeType: 'manual',
      createdById: ctx.userId,
    });
    await pruneVersions(tx, ctx, noteId, newVersion);
    return buildNoteDetail(tx, ctx, updated);
  });
}

export async function setNoteFlags(
  ctx: RoleContext,
  noteId: string,
  input: {
    pinned?: boolean;
    favorite?: boolean;
    icon?: string | null;
    coverUrl?: string | null;
    remindAt?: string | null;
  },
): Promise<{
  id: string;
  pinned: boolean;
  favorite: boolean;
  icon: string | null;
  coverUrl: string | null;
  remindAt: string | null;
}> {
  const icon = input.icon !== undefined ? (input.icon?.trim().slice(0, 64) || null) : undefined;
  const coverUrl = input.coverUrl !== undefined ? (input.coverUrl?.trim() || null) : undefined;
  let remindAt: Date | null | undefined;
  if (input.remindAt !== undefined) {
    if (input.remindAt === null || input.remindAt === '') remindAt = null;
    else {
      const parsed = new Date(input.remindAt);
      if (Number.isNaN(parsed.getTime())) throw new AppError('VALIDATION_ERROR', 'Invalid reminder date', 422);
      remindAt = parsed;
    }
  }
  return db.transaction(async (tx) => {
    const current = await requireActiveNote(tx, ctx.workspaceId, noteId);
    const [updated] = await tx
      .update(notes)
      .set({
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
        ...(input.favorite !== undefined ? { favorite: input.favorite } : {}),
        ...(icon !== undefined ? { icon } : {}),
        ...(coverUrl !== undefined ? { coverUrl } : {}),
        ...(remindAt !== undefined ? { remindAt } : {}),
      })
      .where(eq(notes.id, noteId))
      .returning({
        id: notes.id,
        pinned: notes.pinned,
        favorite: notes.favorite,
        icon: notes.icon,
        coverUrl: notes.coverUrl,
        remindAt: notes.remindAt,
      });
    const row = updated ?? current;
    return {
      id: row.id,
      pinned: row.pinned,
      favorite: row.favorite,
      icon: row.icon ?? null,
      coverUrl: row.coverUrl ?? null,
      remindAt: row.remindAt ? iso(row.remindAt) : null,
    };
  });
}

export async function duplicateNote(ctx: RoleContext, noteId: string): Promise<NoteDetailDTO> {
  const storage = getStorage();
  return db.transaction(async (tx) => {
    const source = await requireActiveNote(tx, ctx.workspaceId, noteId);
    await requireActiveFolder(tx, ctx.workspaceId, source.folderId);

    const newNoteId = crypto.randomUUID();
    const oldAttachments = await tx.select().from(attachments).where(eq(attachments.noteId, noteId));
    const attachmentIdMap = new Map<string, string>();
    const copiedKeys: string[] = [];
    const newAttachmentValues: Array<typeof attachments.$inferInsert> = [];

    for (const old of oldAttachments) {
      const newId = crypto.randomUUID();
      attachmentIdMap.set(old.id, newId);
      const newKey = storageKeyFor(ctx.workspaceId, newNoteId, old.fileName);
      await storage.copy(old.storageKey, newKey, old.mimeType);
      copiedKeys.push(newKey);
      newAttachmentValues.push({
        id: newId,
        noteId: newNoteId,
        workspaceId: ctx.workspaceId,
        fileName: old.fileName,
        storageKey: newKey,
        mimeType: old.mimeType,
        sizeBytes: old.sizeBytes,
        kind: old.kind,
      });
    }

    try {
      let jsonString = JSON.stringify(source.contentJson);
      let html = source.contentHtml;
      for (const [oldId, newId] of attachmentIdMap) {
        const oldUrl = `/api/negar/attachments/${oldId}/content`;
        const newUrl = `/api/negar/attachments/${newId}/content`;
        jsonString = jsonString.split(oldUrl).join(newUrl);
        html = html.split(oldUrl).join(newUrl);
      }
      const contentJson = JSON.parse(jsonString) as TiptapDoc;
      const normalized = normalizeNoteContent(html);
      const sortOrder = await nextSortOrder(tx, ctx.workspaceId, source.folderId);
      const title = `${source.title} (${copySuffix(ctx.locale)})`.slice(0, 300);

      await tx.insert(notes).values({
        id: newNoteId,
        workspaceId: ctx.workspaceId,
        folderId: source.folderId,
        title,
        contentJson,
        contentHtml: normalized.contentHtml,
        contentMarkdown: normalized.contentMarkdown,
        pinned: false,
        favorite: false,
        icon: source.icon,
        coverUrl: source.coverUrl,
        sortOrder,
        version: 1,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      });
      await tx.insert(noteVersions).values({
        noteId: newNoteId,
        version: 1,
        title,
        contentJson,
        contentHtml: normalized.contentHtml,
        contentMarkdown: normalized.contentMarkdown,
        changeType: 'create',
        createdById: ctx.userId,
      });

      if (newAttachmentValues.length > 0) {
        await tx.insert(attachments).values(newAttachmentValues);
      }

      const sourceTags = await tx
        .select({ tagId: noteTags.tagId })
        .from(noteTags)
        .where(eq(noteTags.noteId, noteId));
      if (sourceTags.length > 0) {
        await tx.insert(noteTags).values(sourceTags.map((row) => ({ noteId: newNoteId, tagId: row.tagId })));
      }

      const sourceProps = await tx
        .select({ definitionId: noteProperties.definitionId, value: noteProperties.value })
        .from(noteProperties)
        .where(eq(noteProperties.noteId, noteId));
      if (sourceProps.length > 0) {
        await tx.insert(noteProperties).values(
          sourceProps.map((row) => ({
            noteId: newNoteId,
            definitionId: row.definitionId,
            value: row.value,
          })),
        );
      }

      await syncNoteLinks(tx, ctx.workspaceId, newNoteId, contentJson);
      const [created] = await tx.select().from(notes).where(eq(notes.id, newNoteId)).limit(1);
      return buildNoteDetail(tx, ctx, created);
    } catch (error) {
      await Promise.allSettled(copiedKeys.map((key) => storage.delete(key)));
      throw error;
    }
  });
}

export async function softDeleteNote(ctx: RoleContext, noteId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const note = await requireActiveNote(tx, ctx.workspaceId, noteId);
    const now = new Date();
    await tx.update(notes).set({ deletedAt: now }).where(eq(notes.id, noteId));
    await tx
      .insert(trashItems)
      .values({
        workspaceId: ctx.workspaceId,
        itemType: 'note',
        itemId: noteId,
        name: note.title,
        originalParentId: note.folderId,
        deletedById: ctx.userId,
        deletedAt: now,
      })
      .onConflictDoNothing();
  });
}

/* -------------------------------------------------------------------------- */
/*                                  Search                                    */
/* -------------------------------------------------------------------------- */

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function makeSnippet(markdown: string, query: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~[\]()!|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  if (!query) return plain.slice(0, 140);
  const index = plain.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return plain.slice(0, 140);
  const start = Math.max(0, index - 45);
  const end = Math.min(plain.length, index + query.length + 85);
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`;
}

function buildFolderPaths(folderRows: Array<{ id: string; name: string; parentId: string | null }>) {
  const map = new Map(folderRows.map((row) => [row.id, row]));
  return (folderId: string): string[] => {
    const names: string[] = [];
    const seen = new Set<string>();
    let current = map.get(folderId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      current = current.parentId ? map.get(current.parentId) : undefined;
    }
    return names;
  };
}

export interface SearchOptions {
  query?: string;
  tagId?: string;
  /** Restrict to a folder (and its subfolders by default). */
  folderId?: string;
  includeSubfolders?: boolean;
  favorite?: boolean;
  hasAttachment?: boolean;
  updatedFrom?: string;
  updatedTo?: string;
  sort?: 'relevance' | 'updatedDesc' | 'updatedAsc' | 'titleAsc';
  limit?: number;
}

function buildTsQuery(query: string): string | null {
  const tokens = (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `${token}:*`).join(' & ');
}

function findSnippet(markdown: string, query: string): string {
  if (!query) return makeSnippet(markdown, '');
  const tokens = (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((token) => token.length > 1);
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~[\]()!|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const lower = plain.toLowerCase();
  let index = lower.indexOf(query.toLowerCase());
  if (index < 0) {
    for (const token of tokens) {
      index = lower.indexOf(token);
      if (index >= 0) break;
    }
  }
  if (index < 0) return plain.slice(0, 140);
  const start = Math.max(0, index - 45);
  const end = Math.min(plain.length, index + query.length + 85);
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`;
}

export async function searchNotes(
  ctx: RoleContext,
  options: SearchOptions,
): Promise<NoteSearchResultDTO[]> {
  const q = (options.query ?? '').trim().slice(0, 200);
  const limit = Math.min(Math.max(options.limit ?? 60, 1), 200);
  const conditions = [eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt)];

  if (options.folderId) {
    if (options.includeSubfolders === false) {
      conditions.push(eq(notes.folderId, options.folderId));
    } else {
      const folderIds = await getSubtreeFolderIds(db, ctx.workspaceId, options.folderId);
      conditions.push(inArray(notes.folderId, folderIds));
    }
  }
  if (options.tagId) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(noteTags)
          .where(and(eq(noteTags.noteId, notes.id), eq(noteTags.tagId, options.tagId))),
      ),
    );
  }
  if (options.favorite) conditions.push(eq(notes.favorite, true));
  if (options.hasAttachment) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(attachments)
          .where(and(eq(attachments.noteId, notes.id), eq(attachments.workspaceId, ctx.workspaceId))),
      ),
    );
  }
  if (options.updatedFrom) {
    conditions.push(gte(notes.updatedAt, new Date(`${options.updatedFrom}T00:00:00.000Z`)));
  }
  if (options.updatedTo) {
    conditions.push(lte(notes.updatedAt, new Date(`${options.updatedTo}T23:59:59.999Z`)));
  }

  const lowerQuery = q.toLocaleLowerCase('fa');
  const pattern = `%${escapeLike(q)}%`;
  if (q) {
    const tsQuery = buildTsQuery(q);
    const titleMatch = ilike(notes.title, pattern);
    const contentMatch = ilike(notes.contentMarkdown, pattern);
    // Uses the stored generated column and GIN index defined in migration 0001.
    const fullText = tsQuery
      ? sql`"notes"."search_vector" @@ to_tsquery('simple', ${tsQuery})`
      : undefined;
    const folderMatch = sql`exists (select 1 from folders f where f.id = ${notes.folderId} and f.workspace_id = ${ctx.workspaceId} and f.deleted_at is null and f.name ilike ${pattern})`;
    const tagMatch = sql`exists (select 1 from note_tags nt join tags t on t.id = nt.tag_id where nt.note_id = ${notes.id} and t.name ilike ${pattern})`;
    const propertyMatch = sql`exists (select 1 from note_properties np join property_definitions pd on pd.id = np.definition_id where np.note_id = ${notes.id} and (pd.name ilike ${pattern} or pd.options::text ilike ${pattern} or coalesce(np.value::text, '') ilike ${pattern}))`;
    const attachmentMatch = sql`exists (select 1 from attachments a where a.note_id = ${notes.id} and a.workspace_id = ${ctx.workspaceId} and (a.file_name ilike ${pattern} or a.mime_type ilike ${pattern}))`;
    const textCondition = fullText ? or(titleMatch, contentMatch, fullText) : or(titleMatch, contentMatch);
    const matchCondition = or(textCondition, folderMatch, tagMatch, propertyMatch, attachmentMatch);
    if (matchCondition) conditions.push(matchCondition);
  }

  const sort = options.sort ?? 'relevance';
  const orderBy =
    sort === 'updatedAsc'
      ? [asc(notes.updatedAt)]
      : sort === 'titleAsc'
        ? [asc(notes.title), desc(notes.updatedAt)]
        : sort === 'updatedDesc' || !q || sort !== 'relevance'
          ? [desc(notes.updatedAt)]
          : [
              sql`case when ${notes.title} ilike ${pattern} then 0 when ${notes.contentMarkdown} ilike ${pattern} then 1 else 2 end`,
              desc(notes.updatedAt),
            ];

  const rows = await db
    .select({
      note: notes,
      dailyDate: dailyNotes.date,
    })
    .from(notes)
    .leftJoin(dailyNotes, eq(dailyNotes.noteId, notes.id))
    .where(and(...conditions))
    .orderBy(...orderBy)
    .limit(limit);

  const folderRows = await db
    .select({ id: folders.id, name: folders.name, parentId: folders.parentId })
    .from(folders)
    .where(and(eq(folders.workspaceId, ctx.workspaceId), isNull(folders.deletedAt)));
  const pathFor = buildFolderPaths(folderRows);

  // Extra source lookup only for the returned page of results (bounded, avoids N+1).
  const tagsByNote = new Map<string, ReturnType<typeof tagDto>[]>();
  const tagNamesByNote = new Map<string, string[]>();
  const propsByNote = new Map<string, string[]>();
  const attachmentsByNote = new Map<string, string[]>();
  const resultIds = rows.map((row) => row.note.id);
  if (resultIds.length > 0) {
    const tagRows = await db
      .select({ noteId: noteTags.noteId, tag: tags })
      .from(noteTags)
      .innerJoin(tags, eq(tags.id, noteTags.tagId))
      .where(inArray(noteTags.noteId, resultIds));
    for (const row of tagRows) {
      const list = tagsByNote.get(row.noteId) ?? [];
      list.push(tagDto(row.tag));
      tagsByNote.set(row.noteId, list);
      const names = tagNamesByNote.get(row.noteId) ?? [];
      names.push(row.tag.name);
      tagNamesByNote.set(row.noteId, names);
    }
  }
  if (q && resultIds.length > 0) {
    const [propRows, attRows] = await Promise.all([
      db
        .select({
          noteId: noteProperties.noteId,
          name: propertyDefinitions.name,
          value: noteProperties.value,
        })
        .from(noteProperties)
        .innerJoin(propertyDefinitions, eq(propertyDefinitions.id, noteProperties.definitionId))
        .where(inArray(noteProperties.noteId, resultIds)),
      db
        .select({ noteId: attachments.noteId, fileName: attachments.fileName })
        .from(attachments)
        .where(inArray(attachments.noteId, resultIds)),
    ]);
    for (const row of propRows) {
      const list = propsByNote.get(row.noteId) ?? [];
      list.push(`${row.name} ${String(row.value ?? '')}`);
      propsByNote.set(row.noteId, list);
    }
    for (const row of attRows) {
      const list = attachmentsByNote.get(row.noteId) ?? [];
      list.push(row.fileName);
      attachmentsByNote.set(row.noteId, list);
    }
  }

  return rows.map(({ note, dailyDate }) => {
    const summary: NoteSummaryDTO = {
      id: note.id,
      folderId: note.folderId,
      title: note.title,
      pinned: note.pinned,
      favorite: note.favorite,
      icon: note.icon ?? null,
      coverUrl: note.coverUrl ?? null,
      remindAt: note.remindAt ? iso(note.remindAt) : null,
      sortOrder: note.sortOrder,
      version: note.version,
      createdAt: iso(note.createdAt),
      updatedAt: iso(note.updatedAt),
      dailyDate: dailyDate ?? null,
      tags: tagsByNote.get(note.id) ?? [],
    };
    const folderPath = pathFor(note.folderId);
    const matches: string[] = [];
    const matchedNames: string[] = [];
    if (q) {
      const includes = (value: string) => value.toLocaleLowerCase('fa').includes(lowerQuery);
      if (includes(note.title)) matches.push('title');
      if (includes(note.contentMarkdown)) matches.push('content');
      if (folderPath.some(includes)) {
        matches.push('folder');
        for (const name of folderPath) if (includes(name)) matchedNames.push(name);
      }
      for (const name of tagNamesByNote.get(note.id) ?? []) {
        if (includes(name)) {
          if (!matches.includes('tag')) matches.push('tag');
          matchedNames.push(name);
        }
      }
      for (const text of propsByNote.get(note.id) ?? []) {
        if (includes(text)) {
          if (!matches.includes('property')) matches.push('property');
          matchedNames.push(text.split(' ')[0]);
        }
      }
      for (const name of attachmentsByNote.get(note.id) ?? []) {
        if (includes(name)) {
          if (!matches.includes('attachment')) matches.push('attachment');
          matchedNames.push(name);
        }
      }
      if (matches.length === 0) matches.push('content');
    }
    return {
      ...summary,
      snippet: findSnippet(note.contentMarkdown, q),
      folderPath,
      matches,
      matchedNames: [...new Set(matchedNames)].slice(0, 4),
    };
  });
}

export async function listBacklinks(ctx: RoleContext, targetNoteId: string): Promise<BacklinkDTO[]> {
  await requireActiveNote(db, ctx.workspaceId, targetNoteId);
  const rows = await db
    .select({ source: notes })
    .from(noteLinks)
    .innerJoin(notes, eq(notes.id, noteLinks.sourceNoteId))
    .where(
      and(
        eq(noteLinks.targetNoteId, targetNoteId),
        eq(notes.workspaceId, ctx.workspaceId),
        isNull(notes.deletedAt),
      ),
    )
    .orderBy(desc(notes.updatedAt))
    .limit(100);
  if (rows.length === 0) return [];
  const folderRows = await db
    .select({ id: folders.id, name: folders.name, parentId: folders.parentId })
    .from(folders)
    .where(and(eq(folders.workspaceId, ctx.workspaceId), isNull(folders.deletedAt)));
  const pathFor = buildFolderPaths(folderRows);
  return rows.map(({ source }) => ({
    noteId: source.id,
    title: source.title,
    folderId: source.folderId,
    folderPath: pathFor(source.folderId),
    updatedAt: iso(source.updatedAt),
    snippet: makeSnippet(source.contentMarkdown, ''),
  }));
}

/* -------------------------------------------------------------------------- */
/*                              Note versions                                 */
/* -------------------------------------------------------------------------- */

export async function listNoteVersions(ctx: RoleContext, noteId: string): Promise<NoteVersionDTO[]> {
  await requireActiveNote(db, ctx.workspaceId, noteId);
  const rows = await db
    .select({
      id: noteVersions.id,
      version: noteVersions.version,
      title: noteVersions.title,
      changeType: noteVersions.changeType,
      createdAt: noteVersions.createdAt,
    })
    .from(noteVersions)
    .where(eq(noteVersions.noteId, noteId))
    .orderBy(desc(noteVersions.version));
  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    title: row.title,
    changeType: row.changeType,
    createdAt: iso(row.createdAt),
  }));
}

/** Returns the full stored content of one historical version (with live link labels). */
export async function getNoteVersion(
  ctx: RoleContext,
  noteId: string,
  versionId: string,
): Promise<NoteVersionDetailDTO> {
  await requireActiveNote(db, ctx.workspaceId, noteId);
  const [row] = await db
    .select()
    .from(noteVersions)
    .where(and(eq(noteVersions.id, versionId), eq(noteVersions.noteId, noteId)))
    .limit(1);
  if (!row) throw new AppError('VERSION_NOT_FOUND', 'Version not found', 404);
  const stored = sanitizeTiptapDoc(row.contentJson) as TiptapDoc;
  const { contentJson } = await enrichDocument(db, ctx, stored);
  const contentHtml = enrichInternalLinksHtml(row.contentHtml, collectInternalLinkLabels(contentJson));
  const contentMarkdown = contentHtml === row.contentHtml ? row.contentMarkdown : htmlToMarkdown(contentHtml);
  return {
    id: row.id,
    noteId: row.noteId,
    version: row.version,
    title: row.title,
    changeType: row.changeType,
    createdAt: iso(row.createdAt),
    contentJson,
    contentHtml,
    contentMarkdown,
  };
}

export async function restoreNoteVersion(
  ctx: RoleContext,
  noteId: string,
  versionId: string,
): Promise<NoteDetailDTO> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(notes)
      .where(and(eq(notes.id, noteId), eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt)))
      .for('update');
    if (!current) throw new AppError('NOTE_NOT_FOUND', 'Note not found', 404);

    const [version] = await tx
      .select()
      .from(noteVersions)
      .where(and(eq(noteVersions.id, versionId), eq(noteVersions.noteId, noteId)))
      .limit(1);
    if (!version) throw new AppError('VERSION_NOT_FOUND', 'Version not found', 404);

    const newVersion = current.version + 1;
    const normalized = normalizeNoteContent(version.contentHtml);
    const contentJson = sanitizeTiptapDoc(version.contentJson) as TiptapDoc;
    const [updated] = await tx
      .update(notes)
      .set({
        title: version.title,
        contentJson,
        contentHtml: normalized.contentHtml,
        contentMarkdown: normalized.contentMarkdown,
        version: newVersion,
        updatedAt: new Date(),
        updatedById: ctx.userId,
      })
      .where(eq(notes.id, noteId))
      .returning();

    await tx.insert(noteVersions).values({
      noteId,
      version: newVersion,
      title: version.title,
      contentJson,
      contentHtml: normalized.contentHtml,
      contentMarkdown: normalized.contentMarkdown,
      changeType: 'restore',
      createdById: ctx.userId,
    });
    await syncNoteLinks(tx, ctx.workspaceId, noteId, contentJson);
    await pruneVersions(tx, ctx, noteId, newVersion);
    return buildNoteDetail(tx, ctx, updated);
  });
}

/* -------------------------------------------------------------------------- */
/*                          Attachment helpers used here                      */
/* -------------------------------------------------------------------------- */

export async function listNoteAttachments(ctx: RoleContext, noteId: string): Promise<AttachmentDTO[]> {
  await requireActiveNote(db, ctx.workspaceId, noteId);
  const rows = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.noteId, noteId), eq(attachments.workspaceId, ctx.workspaceId)))
    .orderBy(asc(attachments.createdAt));
  return rows.map(attachmentDto);
}

import JSZip from 'jszip';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '../db';
import {
  attachments,
  bases,
  canvasAssets,
  canvases,
  dailyNotes,
  folders,
  noteProperties,
  notes,
  noteTags,
  noteVersions,
  propertyDefinitions,
  tags,
  trashItems,
  userSettings,
  workspaces,
} from '../db/schema';
import { getStorage, storageKeyFor } from '../storage';
import { normalizeNoteContent, sanitizeTiptapDoc } from '../markdown/server';
import { attachmentDto, folderDto, iso, nextSortOrder, requireActiveFolder, settingsToDto, tagDto, untitled } from './shared';
import { createNoteRecord, buildNoteDetail } from './notes';
import { ensureInboxFolder } from './shared';
import type {
  AttachmentDTO,
  BaseDTO,
  CanvasDTO,
  FolderDTO,
  NoteDetailDTO,
  NoteSummaryDTO,
  NoteVersionDTO,
  PropertyDefinitionDTO,
  RoleContext,
  TagDTO,
  TiptapDoc,
  UserSettingsDTO,
} from '../types';

export const BACKUP_FORMAT = 'negar-backup-v1';

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  appVersion: string;
  workspace: Record<string, unknown>;
  settings: UserSettingsDTO;
  folders: Array<Record<string, unknown>>;
  notes: Array<Record<string, unknown>>;
  versions: Array<Record<string, unknown>>;
  tags: Array<Record<string, unknown>>;
  propertyDefinitions: Array<Record<string, unknown>>;
  noteTags: Array<Record<string, unknown>>;
  noteProperties: Array<Record<string, unknown>>;
  dailyNotes: Array<Record<string, unknown>>;
  attachments: Array<Record<string, unknown>>;
  bases: Array<Record<string, unknown>>;
  canvases: Array<Record<string, unknown>>;
  canvasAssets: Array<Record<string, unknown>>;
  trashItems: Array<Record<string, unknown>>;
}

/* -------------------------------------------------------------------------- */
/*                                  Backup                                    */
/* -------------------------------------------------------------------------- */

export async function createBackup(ctx: RoleContext): Promise<BackupFile> {
  const storage = getStorage();
  const [folderRows, noteRows, versionRows, tagRows, defRows, noteTagRows, notePropRows, dailyRows, attRows, baseRows, canvasRows, assetRows, trashRows, settingsRows, workspaceRows] =
    await Promise.all([
      db.select().from(folders).where(eq(folders.workspaceId, ctx.workspaceId)).orderBy(asc(folders.sortOrder)),
      db.select().from(notes).where(eq(notes.workspaceId, ctx.workspaceId)).orderBy(asc(notes.sortOrder)),
      db
        .select({ version: noteVersions })
        .from(noteVersions)
        .innerJoin(notes, eq(notes.id, noteVersions.noteId))
        .where(eq(notes.workspaceId, ctx.workspaceId))
        .orderBy(asc(noteVersions.version)),
      db.select().from(tags).where(eq(tags.workspaceId, ctx.workspaceId)),
      db.select().from(propertyDefinitions).where(eq(propertyDefinitions.workspaceId, ctx.workspaceId)),
      db
        .select({ noteId: noteTags.noteId, tagId: noteTags.tagId })
        .from(noteTags)
        .innerJoin(notes, eq(notes.id, noteTags.noteId))
        .where(eq(notes.workspaceId, ctx.workspaceId)),
      db
        .select({ noteId: noteProperties.noteId, definitionId: noteProperties.definitionId, value: noteProperties.value })
        .from(noteProperties)
        .innerJoin(notes, eq(notes.id, noteProperties.noteId))
        .where(eq(notes.workspaceId, ctx.workspaceId)),
      db.select().from(dailyNotes).where(eq(dailyNotes.workspaceId, ctx.workspaceId)),
      db.select().from(attachments).where(eq(attachments.workspaceId, ctx.workspaceId)),
      db.select().from(bases).where(eq(bases.workspaceId, ctx.workspaceId)),
      db.select().from(canvases).where(eq(canvases.workspaceId, ctx.workspaceId)),
      db.select().from(canvasAssets).where(eq(canvasAssets.workspaceId, ctx.workspaceId)),
      db.select().from(trashItems).where(eq(trashItems.workspaceId, ctx.workspaceId)),
      db.select().from(userSettings).where(eq(userSettings.userId, ctx.userId)).limit(1),
      db.select().from(workspaces).where(eq(workspaces.id, ctx.workspaceId)).limit(1),
    ]);

  const attachmentFiles: Array<Record<string, unknown>> = [];
  for (const row of attRows) {
    let contentBase64: string | null = null;
    try {
      contentBase64 = (await storage.get(row.storageKey)).toString('base64');
    } catch {
      contentBase64 = null;
    }
    attachmentFiles.push({
      id: row.id,
      noteId: row.noteId,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      kind: row.kind,
      createdAt: iso(row.createdAt),
      contentBase64,
    });
  }

  const canvasAssetFiles: Array<Record<string, unknown>> = [];
  for (const row of assetRows) {
    let contentBase64: string | null = null;
    try {
      contentBase64 = (await storage.get(row.storageKey)).toString('base64');
    } catch {
      contentBase64 = null;
    }
    canvasAssetFiles.push({
      id: row.id,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      createdAt: iso(row.createdAt),
      contentBase64,
    });
  }

  return {
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    appVersion: '2.0.0',
    workspace: { name: workspaceRows[0]?.name ?? '' },
    settings: settingsRows[0] ? settingsToDto(settingsRows[0]) : ({} as UserSettingsDTO),
    folders: folderRows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      name: row.name,
      pinned: row.pinned,
      sortOrder: row.sortOrder,
      systemKey: row.systemKey,
      deletedAt: row.deletedAt ? iso(row.deletedAt) : null,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    })),
    notes: noteRows.map((row) => ({
      id: row.id,
      folderId: row.folderId,
      title: row.title,
      contentJson: row.contentJson,
      contentHtml: row.contentHtml,
      contentMarkdown: row.contentMarkdown,
      pinned: row.pinned,
      favorite: row.favorite,
      icon: row.icon,
      coverUrl: row.coverUrl,
      remindAt: row.remindAt ? iso(row.remindAt) : null,
      sortOrder: row.sortOrder,
      version: row.version,
      deletedAt: row.deletedAt ? iso(row.deletedAt) : null,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    })),
    versions: versionRows.map(({ version }) => ({
      id: version.id,
      noteId: version.noteId,
      version: version.version,
      title: version.title,
      contentJson: version.contentJson,
      contentHtml: version.contentHtml,
      contentMarkdown: version.contentMarkdown,
      changeType: version.changeType,
      createdAt: iso(version.createdAt),
    })),
    tags: tagRows.map((row) => ({ id: row.id, name: row.name, color: row.color, createdAt: iso(row.createdAt) })),
    propertyDefinitions: defRows.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      options: row.options,
      createdAt: iso(row.createdAt),
    })),
    noteTags: noteTagRows,
    noteProperties: notePropRows,
    dailyNotes: dailyRows.map((row) => ({ noteId: row.noteId, date: row.date, createdAt: iso(row.createdAt) })),
    attachments: attachmentFiles,
    bases: baseRows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      config: row.config,
      version: row.version,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    })),
    canvases: canvasRows.map((row) => ({
      id: row.id,
      title: row.title,
      data: row.data,
      version: row.version,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    })),
    canvasAssets: canvasAssetFiles,
    trashItems: trashRows.map((row) => ({
      id: row.id,
      itemType: row.itemType,
      itemId: row.itemId,
      name: row.name,
      originalParentId: row.originalParentId,
      deletedAt: iso(row.deletedAt),
    })),
  };
}

/* -------------------------------------------------------------------------- */
/*                            Markdown zip export                             */
/* -------------------------------------------------------------------------- */

function safePathSegment(value: string): string {
  return (value || 'folder').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80) || 'folder';
}

export async function exportAllMarkdownZip(ctx: RoleContext): Promise<Buffer> {
  const [folderRows, noteRows] = await Promise.all([
    db.select().from(folders).where(and(eq(folders.workspaceId, ctx.workspaceId), isNull(folders.deletedAt))),
    db
      .select()
      .from(notes)
      .where(and(eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt)))
      .orderBy(asc(notes.sortOrder)),
  ]);
  const folderMap = new Map(folderRows.map((row) => [row.id, row]));
  const pathFor = (folderId: string): string[] => {
    const names: string[] = [];
    const seen = new Set<string>();
    let current = folderMap.get(folderId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(safePathSegment(current.name));
      current = current.parentId ? folderMap.get(current.parentId) : undefined;
    }
    return names;
  };
  const zip = new JSZip();
  const used = new Set<string>();
  for (const note of noteRows) {
    const dir = pathFor(note.folderId).join('/');
    let name = safePathSegment(note.title).replace(/\.md$/i, '');
    let full = `${dir ? `${dir}/` : ''}${name}.md`;
    let counter = 2;
    while (used.has(full)) {
      full = `${dir ? `${dir}/` : ''}${name}-${counter}.md`;
      counter += 1;
    }
    used.add(full);
    zip.file(full, `# ${note.title}\n\n${note.contentMarkdown}\n`);
  }
  zip.file(
    'README.txt',
    'Negar Markdown export\nEach note is stored as a Markdown file inside a folder matching its place in the workspace tree.\n',
  );
  const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return data;
}

/* -------------------------------------------------------------------------- */
/*                               Markdown import                              */
/* -------------------------------------------------------------------------- */

export async function importMarkdownNote(
  ctx: RoleContext,
  input: { title: string; folderId?: string | null; contentJson: Record<string, unknown>; contentHtml: string },
): Promise<NoteDetailDTO> {
  const normalized = normalizeNoteContent(input.contentHtml);
  const contentJson = sanitizeTiptapDoc(input.contentJson) as TiptapDoc;
  return db.transaction(async (tx) => {
    const folder = input.folderId
      ? await requireActiveFolder(tx, ctx.workspaceId, input.folderId)
      : await ensureInboxFolder(tx, ctx.workspaceId, ctx.locale);
    const title = input.title.trim().slice(0, 300) || untitled(ctx.locale);
    const sortOrder = await nextSortOrder(tx, ctx.workspaceId, folder.id);
    const [row] = await tx
      .insert(notes)
      .values({
        workspaceId: ctx.workspaceId,
        folderId: folder.id,
        title,
        contentJson,
        contentHtml: normalized.contentHtml,
        contentMarkdown: normalized.contentMarkdown,
        sortOrder,
        version: 1,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      })
      .returning();
    await tx.insert(noteVersions).values({
      noteId: row.id,
      version: 1,
      title,
      contentJson,
      contentHtml: normalized.contentHtml,
      contentMarkdown: normalized.contentMarkdown,
      changeType: 'create',
      createdById: ctx.userId,
    });
    return buildNoteDetail(tx, ctx, row);
  });
}

/**
 * Creates or reuses a folder for each path segment of an imported archive.
 * Imported folders are created inside the workspace Inbox so they never overwrite
 * existing structural folders.
 */
async function resolveImportFolder(ctx: RoleContext, segments: string[]): Promise<string> {
  const inbox = await ensureInboxFolder(db, ctx.workspaceId, ctx.locale);
  let parentId = inbox.id;
  for (const raw of segments) {
    const name = raw.trim().slice(0, 120);
    if (!name) continue;
    const [existing] = await db
      .select({ id: folders.id })
      .from(folders)
      .where(
        and(
          eq(folders.workspaceId, ctx.workspaceId),
          eq(folders.parentId, parentId),
          eq(folders.name, name),
          isNull(folders.deletedAt),
        ),
      )
      .limit(1);
    if (existing) {
      parentId = existing.id;
      continue;
    }
    const sortOrder = await nextSortOrder(db, ctx.workspaceId, parentId);
    const [created] = await db
      .insert(folders)
      .values({ workspaceId: ctx.workspaceId, parentId, name, sortOrder })
      .returning({ id: folders.id });
    parentId = created.id;
  }
  return parentId;
}

export async function importMarkdownBatch(
  ctx: RoleContext,
  entries: Array<{
    path?: string;
    title: string;
    contentJson: Record<string, unknown>;
    contentHtml: string;
  }>,
  preserveFolders = true,
): Promise<{ imported: number; folderId: string | null }> {
  let lastFolderId: string | null = null;
  let imported = 0;
  for (const entry of entries) {
    const segments = preserveFolders && entry.path
      ? entry.path
          .replace(/\\/g, '/')
          .split('/')
          .slice(0, -1)
          .map((part) => part.trim())
          .filter((part) => part && part !== '.' && part !== '..')
      : [];
    const folderId = await resolveImportFolder(ctx, segments);
    await importMarkdownNote(ctx, {
      title: entry.title,
      folderId,
      contentJson: entry.contentJson,
      contentHtml: entry.contentHtml,
    });
    lastFolderId = folderId;
    imported += 1;
  }
  return { imported, folderId: lastFolderId };
}

export { restoreBackup } from './backup-restore';

/* -------------------------------------------------------------------------- */
/*                       Lightweight workspace export DTO                     */
/* -------------------------------------------------------------------------- */

export interface WorkspaceExportDTO {
  folders: FolderDTO[];
  notes: NoteSummaryDTO[];
  tags: TagDTO[];
  propertyDefinitions: PropertyDefinitionDTO[];
  attachments: AttachmentDTO[];
  versions: NoteVersionDTO[];
  bases: BaseDTO[];
  canvases: CanvasDTO[];
}

export { attachmentDto, folderDto, tagDto };

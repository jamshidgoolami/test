import { and, eq, inArray, sql } from 'drizzle-orm';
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
import { AppError } from '../errors';
import { getStorage, storageKeyFor } from '../storage';
import { normalizeNoteContent, sanitizeTiptapDoc } from '../markdown/server';
import { ensureInboxFolder } from './shared';
import type { BackupFile } from './backup';
import type { RoleContext, TiptapDoc } from '../types';

type Raw = Record<string, unknown>;

const MAX_RESTORE_BYTES = 200 * 1024 * 1024;

function reqString(obj: Raw, key: string, max = 10_000_000): string {
  const value = obj[key];
  if (typeof value !== 'string') throw new AppError('BACKUP_INVALID', `Backup field "${key}" is invalid`, 422);
  if (value.length > max) throw new AppError('BACKUP_INVALID', `Backup field "${key}" is too large`, 422);
  return value;
}

function optString(obj: Raw, key: string, fallback = ''): string {
  const value = obj[key];
  return typeof value === 'string' ? value : fallback;
}

function reqUuid(obj: Raw, key: string): string {
  const value = obj[key];
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new AppError('BACKUP_INVALID', `Backup field "${key}" is not a valid id`, 422);
  }
  return value;
}

function optUuid(obj: Raw, key: string): string | null {
  const value = obj[key];
  if (value === null || value === undefined) return null;
  return reqUuid(obj, key);
}

function num(obj: Raw, key: string, fallback = 0): number {
  const value = Number(obj[key]);
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

function dateOrNow(obj: Raw, key: string): Date {
  const value = obj[key];
  if (typeof value === 'string') {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date();
}

function jsonObject(obj: Raw, key: string, fallback: Record<string, unknown>): Record<string, unknown> {
  const value = obj[key];
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : fallback;
}

function decodeBase64(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const buffer = Buffer.from(value, 'base64');
    return buffer.length > 0 ? buffer : null;
  } catch {
    return null;
  }
}

function safeDateString(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return value;
}

export async function restoreBackup(
  ctx: RoleContext,
  input: { mode: 'replace' | 'merge'; backup: BackupFile },
): Promise<{
  mode: 'replace' | 'merge';
  restored: { folders: number; notes: number; attachments: number; versions: number; bases: number; canvases: number };
}> {
  const backup = input.backup;
  if (backup.format !== 'negar-backup-v1') {
    throw new AppError('BACKUP_INVALID', 'Unsupported backup format', 422);
  }
  // Origin check in the service layer: a payload may never target another
  // workspace or user. Only the caller's own context is used as destination.
  const declaredScope = (backup as { workspace?: Record<string, unknown> }).workspace;
  if (declaredScope && typeof declaredScope === 'object') {
    const declaredWorkspace = declaredScope.id ?? declaredScope.workspaceId;
    if (typeof declaredWorkspace === 'string' && declaredWorkspace && declaredWorkspace !== ctx.workspaceId) {
      throw new AppError('FORBIDDEN', 'Backup belongs to a different workspace', 403);
    }
    const declaredOwner = declaredScope.ownerId ?? declaredScope.userId;
    if (typeof declaredOwner === 'string' && declaredOwner && declaredOwner !== ctx.userId) {
      throw new AppError('FORBIDDEN', 'Backup belongs to a different user', 403);
    }
  }
  // Top-level scope fields in a crafted payload must never redirect writes
  // to another workspace/user; only the caller's verified context is used.
  const topLevel = backup as unknown as Record<string, unknown>;
  for (const key of ['workspaceId', 'workspace_id']) {
    const value = topLevel[key];
    if (typeof value === 'string' && value && value !== ctx.workspaceId) {
      throw new AppError('FORBIDDEN', 'Backup belongs to a different workspace', 403);
    }
  }
  for (const key of ['userId', 'user_id', 'ownerId', 'owner_id']) {
    const value = topLevel[key];
    if (typeof value === 'string' && value && value !== ctx.userId) {
      throw new AppError('FORBIDDEN', 'Backup belongs to a different user', 403);
    }
  }
  const replace = input.mode === 'replace';
  const totalBase64 = [...(backup.attachments ?? []), ...(backup.canvasAssets ?? [])].reduce(
    (sum, item) => sum + (typeof item.contentBase64 === 'string' ? item.contentBase64.length : 0),
    0,
  );
  // base64 expands bytes by ~4/3; reject before allocating the decoded buffers.
  if (totalBase64 > Math.ceil((MAX_RESTORE_BYTES * 4) / 3) + 1024) {
    throw new AppError('BACKUP_TOO_LARGE', 'Backup file is too large to restore', 413);
  }

  const storage = getStorage();

  // In replace mode IDs are kept when free so links and repeated backups stay stable.
  // IDs that already belong to another workspace get a fresh UUID. In merge mode every
  // restored row gets a fresh ID so restoring the same backup twice is safe.
  const conflictSets: Record<string, Set<string>> = {
    folders: new Set(),
    notes: new Set(),
    tags: new Set(),
    defs: new Set(),
    assets: new Set(),
    attachments: new Set(),
    bases: new Set(),
    canvases: new Set(),
    versions: new Set(),
  };
  let oldStorageKeys: string[] = [];
  if (replace) {
    const [conflicts, oldFiles] = await Promise.all([
      db.execute(sql`
        select 'folders' as kind, id::text as id from folders where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'notes', id::text from notes where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'tags', id::text from tags where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'defs', id::text from property_definitions where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'assets', id::text from canvas_assets where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'attachments', id::text from attachments where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'bases', id::text from bases where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'canvases', id::text from canvases where workspace_id <> ${ctx.workspaceId}::uuid
        union all select 'versions', v.id::text from note_versions v join notes n on n.id = v.note_id where n.workspace_id <> ${ctx.workspaceId}::uuid
      `),
      Promise.all([
        db.select({ key: attachments.storageKey }).from(attachments).where(eq(attachments.workspaceId, ctx.workspaceId)),
        db.select({ key: canvasAssets.storageKey }).from(canvasAssets).where(eq(canvasAssets.workspaceId, ctx.workspaceId)),
      ]),
    ]);
    for (const row of (conflicts.rows ?? []) as Array<{ kind: string; id: string }>) {
      conflictSets[row.kind]?.add(row.id);
    }
    oldStorageKeys = [...oldFiles[0].map((row) => row.key), ...oldFiles[1].map((row) => row.key)];
  }

  const idFor = (kind: string, oldId: string): string => {
    if (replace && !conflictSets[kind]?.has(oldId)) return oldId;
    return crypto.randomUUID();
  };

  const folderRows = backup.folders ?? [];
  const noteRows = backup.notes ?? [];
  const tagRows = backup.tags ?? [];
  const definitionRows = backup.propertyDefinitions ?? [];
  const attachmentRows = backup.attachments ?? [];
  const assetRows = backup.canvasAssets ?? [];

  const folderIdMap = new Map<string, string>();
  const noteIdMap = new Map<string, string>();
  const tagIdMap = new Map<string, string>();
  const defIdMap = new Map<string, string>();
  const assetIdMap = new Map<string, string>();
  const attachmentIdMap = new Map<string, string>();
  const baseIdMap = new Map<string, string>();
  const canvasIdMap = new Map<string, string>();
  const versionIdMap = new Map<string, string>();

  for (const row of folderRows) folderIdMap.set(reqUuid(row, 'id'), idFor('folders', reqUuid(row, 'id')));
  for (const row of noteRows) noteIdMap.set(reqUuid(row, 'id'), idFor('notes', reqUuid(row, 'id')));
  for (const row of attachmentRows) {
    const oldId = reqUuid(row, 'id');
    attachmentIdMap.set(oldId, idFor('attachments', oldId));
  }
  for (const row of assetRows) {
    const oldId = reqUuid(row, 'id');
    assetIdMap.set(oldId, idFor('assets', oldId));
  }
  for (const row of backup.bases ?? []) {
    const oldId = reqUuid(row, 'id');
    baseIdMap.set(oldId, idFor('bases', oldId));
  }
  for (const row of backup.canvases ?? []) {
    const oldId = reqUuid(row, 'id');
    canvasIdMap.set(oldId, idFor('canvases', oldId));
  }
  for (const row of backup.versions ?? []) {
    const oldId = reqUuid(row, 'id');
    versionIdMap.set(oldId, idFor('versions', oldId));
  }

  // Replacements for every ID that actually changed (merge always changes them).
  const replacements: Array<[string, string]> = [];
  for (const map of [noteIdMap, folderIdMap, attachmentIdMap, assetIdMap, tagIdMap, defIdMap]) {
    for (const [oldId, newId] of map) {
      if (oldId !== newId) replacements.push([oldId, newId]);
    }
  }
  const remapText = (text: string): string => {
    let result = text;
    for (const [oldId, newId] of replacements) {
      result = result.split(oldId).join(newId);
    }
    return result;
  };
  const remapJson = (json: Record<string, unknown>): Record<string, unknown> => {
    if (replacements.length === 0) return json;
    return JSON.parse(remapText(JSON.stringify(json))) as Record<string, unknown>;
  };

  const writtenKeys: string[] = [];
  const skippedWrites = new Set<string>();

  try {
    const summary = await db.transaction(async (tx) => {
      if (replace) {
        // Remove all content of the current workspace; the workspace row and settings stay.
        await tx.delete(notes).where(eq(notes.workspaceId, ctx.workspaceId));
        await tx.delete(folders).where(eq(folders.workspaceId, ctx.workspaceId));
        await tx.delete(tags).where(eq(tags.workspaceId, ctx.workspaceId));
        await tx.delete(propertyDefinitions).where(eq(propertyDefinitions.workspaceId, ctx.workspaceId));
        await tx.delete(bases).where(eq(bases.workspaceId, ctx.workspaceId));
        await tx.delete(canvases).where(eq(canvases.workspaceId, ctx.workspaceId));
        await tx.delete(canvasAssets).where(eq(canvasAssets.workspaceId, ctx.workspaceId));
        await tx.delete(trashItems).where(eq(trashItems.workspaceId, ctx.workspaceId));
      }

      // Merge must not rename the destination workspace; replace restores the backed-up name.
      const workspaceName = replace && typeof backup.workspace?.name === 'string' ? backup.workspace.name.trim().slice(0, 200) : '';
      if (workspaceName) {
        await tx.update(workspaces).set({ name: workspaceName, updatedAt: new Date() }).where(eq(workspaces.id, ctx.workspaceId));
      }

      // Settings: replace updates the existing row (or inserts one); merge applies the same way.
      if (backup.settings && typeof backup.settings === 'object') {
        const s = backup.settings as Partial<BackupFile['settings']>;
        const settingsValues = {
          locale: s.locale === 'en' ? ('en' as const) : ('fa' as const),
          calendar: s.calendar === 'gregorian' ? ('gregorian' as const) : ('jalali' as const),
          theme: s.theme === 'dark' ? ('dark' as const) : ('light' as const),
          fontFamily:
            s.fontFamily === 'inter' || s.fontFamily === 'system'
              ? (s.fontFamily as 'inter' | 'system')
              : ('vazirmatn' as const),
          fontSize: Math.min(24, Math.max(12, Number(s.fontSize) || 16)),
          contentWidth: Math.min(1200, Math.max(560, Number(s.contentWidth) || 768)),
          editorModeDefault:
            s.editorModeDefault === 'source' || s.editorModeDefault === 'read'
              ? s.editorModeDefault
              : ('edit' as const),
          textDirection:
            s.textDirection === 'rtl' || s.textDirection === 'ltr' ? s.textDirection : ('auto' as const),
          showToolbar: s.showToolbar !== false,
          autosaveEnabled: s.autosaveEnabled !== false,
          autosaveDelay: Math.min(5000, Math.max(300, Number(s.autosaveDelay) || 900)),
          dateFormat: s.dateFormat === 'short' || s.dateFormat === 'long' ? s.dateFormat : ('medium' as const),
          versionRetentionCount: Math.min(1000, Math.max(0, Number(s.versionRetentionCount ?? 50))),
          versionRetentionDays: Math.min(3650, Math.max(0, Number(s.versionRetentionDays ?? 0))),
        };
        await tx
          .insert(userSettings)
          .values({ userId: ctx.userId, ...settingsValues })
          .onConflictDoUpdate({ target: userSettings.userId, set: { ...settingsValues, updatedAt: new Date() } });
      }

      // Folders: parents before children. In merge mode system keys are rebuilt below so the
      // workspace keeps a single inbox/daily folder.
      const folderByOldId = new Map<string, Raw>();
      for (const row of folderRows) folderByOldId.set(reqUuid(row, 'id'), row);
      const insertedFolders = new Set<string>();
      const insertFolder = async (oldId: string, depth: number) => {
        if (insertedFolders.has(oldId)) return;
        if (depth > 200) throw new AppError('BACKUP_INVALID', 'Folder hierarchy is too deep', 422);
        const row = folderByOldId.get(oldId);
        if (!row) return;
        const parentOld = optUuid(row, 'parentId');
        if (parentOld && folderByOldId.has(parentOld)) await insertFolder(parentOld, depth + 1);
        const systemKey = replace && typeof row.systemKey === 'string' ? row.systemKey : null;
        await tx.insert(folders).values({
          id: folderIdMap.get(oldId)!,
          workspaceId: ctx.workspaceId,
          parentId: parentOld && folderByOldId.has(parentOld) ? (folderIdMap.get(parentOld) ?? null) : null,
          name: reqString(row, 'name', 200).slice(0, 200) || 'folder',
          pinned: Boolean(row.pinned),
          sortOrder: num(row, 'sortOrder', 1000),
          systemKey,
          deletedAt: row.deletedAt ? dateOrNow(row, 'deletedAt') : null,
          createdAt: dateOrNow(row, 'createdAt'),
          updatedAt: dateOrNow(row, 'updatedAt'),
        });
        insertedFolders.add(oldId);
      };
      for (const oldId of folderByOldId.keys()) await insertFolder(oldId, 0);
      const inbox = await ensureInboxFolder(tx, ctx.workspaceId, ctx.locale);

      // Tags: deduplicate by name so merging into a workspace with existing tags never
      // violates the (workspace_id, name) unique index and note_tags stays valid.
      const existingTags = await tx
        .select({ id: tags.id, name: tags.name })
        .from(tags)
        .where(eq(tags.workspaceId, ctx.workspaceId));
      const tagIdByName = new Map(existingTags.map((row) => [row.name.trim().toLowerCase(), row.id]));
      for (const row of tagRows) {
        const oldId = reqUuid(row, 'id');
        const name = reqString(row, 'name', 120).slice(0, 120);
        const key = name.trim().toLowerCase();
        const existingId = tagIdByName.get(key);
        if (existingId) {
          tagIdMap.set(oldId, existingId);
          continue;
        }
        const newId = idFor('tags', oldId);
        await tx.insert(tags).values({
          id: newId,
          workspaceId: ctx.workspaceId,
          name,
          color: /^#[0-9a-f]{6}$/i.test(optString(row, 'color')) ? optString(row, 'color') : '#0f766e',
          createdAt: dateOrNow(row, 'createdAt'),
        });
        tagIdMap.set(oldId, newId);
        tagIdByName.set(key, newId);
      }

      // Property definitions: same name-based deduplication.
      const existingDefs = await tx
        .select({ id: propertyDefinitions.id, name: propertyDefinitions.name })
        .from(propertyDefinitions)
        .where(eq(propertyDefinitions.workspaceId, ctx.workspaceId));
      const defIdByName = new Map(existingDefs.map((row) => [row.name.trim().toLowerCase(), row.id]));
      for (const row of definitionRows) {
        const oldId = reqUuid(row, 'id');
        const name = reqString(row, 'name', 160).slice(0, 160);
        const key = name.trim().toLowerCase();
        const existingId = defIdByName.get(key);
        if (existingId) {
          defIdMap.set(oldId, existingId);
          continue;
        }
        const type = optString(row, 'type', 'text');
        if (!['text', 'number', 'date', 'checkbox', 'select', 'multiselect', 'url'].includes(type)) {
          defIdMap.delete(oldId);
          continue;
        }
        const newId = idFor('defs', oldId);
        await tx.insert(propertyDefinitions).values({
          id: newId,
          workspaceId: ctx.workspaceId,
          name,
          type: type as 'text',
          options: Array.isArray(row.options) ? (row.options as string[]).slice(0, 100).map(String) : [],
          createdAt: dateOrNow(row, 'createdAt'),
        });
        defIdMap.set(oldId, newId);
        defIdByName.set(key, newId);
      }

      // Notes. HTML and JSON references to remapped attachment/note IDs are rewritten too.
      for (const row of noteRows) {
        const oldId = reqUuid(row, 'id');
        const oldFolder = optUuid(row, 'folderId');
        const folderId = (oldFolder && folderIdMap.get(oldFolder)) || inbox.id;
        const rawJson = jsonObject(row, 'contentJson', { type: 'doc', content: [{ type: 'paragraph' }] });
        const contentJson = sanitizeTiptapDoc(remapJson(rawJson));
        const html = remapText(optString(row, 'contentHtml'));
        const normalized = normalizeNoteContent(html);
        const fallbackMarkdown = remapText(optString(row, 'contentMarkdown'));
        const deletedAt = row.deletedAt ? dateOrNow(row, 'deletedAt') : null;
        await tx.insert(notes).values({
          id: noteIdMap.get(oldId)!,
          workspaceId: ctx.workspaceId,
          folderId,
          title: reqString(row, 'title', 400).slice(0, 300) || 'Untitled',
          contentJson: { type: 'doc', ...contentJson } as TiptapDoc,
          contentHtml: normalized.contentHtml,
          contentMarkdown: normalized.contentMarkdown || fallbackMarkdown,
          pinned: Boolean(row.pinned),
          favorite: Boolean(row.favorite),
          icon: typeof row.icon === 'string' ? row.icon.slice(0, 64) : null,
          coverUrl: typeof row.coverUrl === 'string' ? row.coverUrl.slice(0, 2048) : null,
          remindAt: typeof row.remindAt === 'string' && !Number.isNaN(new Date(row.remindAt).getTime()) ? new Date(row.remindAt) : null,
          sortOrder: num(row, 'sortOrder', 1000),
          version: Math.max(1, num(row, 'version', 1)),
          deletedAt,
          createdAt: dateOrNow(row, 'createdAt'),
          updatedAt: dateOrNow(row, 'updatedAt'),
        });
      }

      // Versions
      let versionCount = 0;
      for (const row of backup.versions ?? []) {
        const oldNoteId = reqUuid(row, 'noteId');
        const newNoteId = noteIdMap.get(oldNoteId);
        if (!newNoteId) continue;
        const rawJson = jsonObject(row, 'contentJson', { type: 'doc', content: [{ type: 'paragraph' }] });
        const changeTypeRaw = optString(row, 'changeType', 'autosave');
        const changeType = ['create', 'autosave', 'manual', 'restore', 'overwrite'].includes(changeTypeRaw)
          ? (changeTypeRaw as 'autosave')
          : 'autosave';
        const normalized = normalizeNoteContent(remapText(optString(row, 'contentHtml')));
        const oldVersionId = reqUuid(row, 'id');
        await tx
          .insert(noteVersions)
          .values({
            id: versionIdMap.get(oldVersionId) ?? idFor('versions', oldVersionId),
            noteId: newNoteId,
            version: Math.max(1, num(row, 'version', 1)),
            title: reqString(row, 'title', 400).slice(0, 300) || 'Untitled',
            contentJson: { type: 'doc', ...sanitizeTiptapDoc(remapJson(rawJson)) } as TiptapDoc,
            contentHtml: normalized.contentHtml,
            contentMarkdown: normalized.contentMarkdown || remapText(optString(row, 'contentMarkdown')),
            changeType,
            createdAt: dateOrNow(row, 'createdAt'),
          })
          .onConflictDoNothing();
        versionCount += 1;
      }

      // Note tags (deduplicated pairs)
      const tagLinks = new Set<string>();
      for (const row of backup.noteTags ?? []) {
        const noteId = noteIdMap.get(optString(row, 'noteId'));
        const tagId = tagIdMap.get(optString(row, 'tagId'));
        if (!noteId || !tagId) continue;
        const key = `${noteId}:${tagId}`;
        if (tagLinks.has(key)) continue;
        tagLinks.add(key);
        await tx.insert(noteTags).values({ noteId, tagId }).onConflictDoNothing();
      }

      // Note properties
      for (const row of backup.noteProperties ?? []) {
        const noteId = noteIdMap.get(optString(row, 'noteId'));
        const definitionId = defIdMap.get(optString(row, 'definitionId'));
        if (!noteId || !definitionId) continue;
        await tx
          .insert(noteProperties)
          .values({ noteId, definitionId, value: row.value ?? null })
          .onConflictDoNothing();
      }

      // Daily notes
      for (const row of backup.dailyNotes ?? []) {
        const noteId = noteIdMap.get(optString(row, 'noteId'));
        const date = safeDateString(row.date);
        if (!noteId || !date) continue;
        await tx.insert(dailyNotes).values({ workspaceId: ctx.workspaceId, noteId, date }).onConflictDoNothing();
      }

      // Attachments and their files
      let attachmentCount = 0;
      for (const row of backup.attachments ?? []) {
        const oldId = reqUuid(row, 'id');
        const oldNoteId = optUuid(row, 'noteId');
        const noteId = oldNoteId ? noteIdMap.get(oldNoteId) : null;
        const newId = attachmentIdMap.get(oldId);
        if (!noteId || !newId) continue;
        const content = decodeBase64(row.contentBase64);
        if (!content) continue;
        const fileName = reqString(row, 'fileName', 300).slice(0, 300) || 'file';
        const mimeType = optString(row, 'mimeType', 'application/octet-stream').slice(0, 120);
        const key = storageKeyFor(ctx.workspaceId, noteId, fileName);
        await storage.put(key, content, mimeType);
        writtenKeys.push(key);
        await tx.insert(attachments).values({
          id: newId,
          noteId,
          workspaceId: ctx.workspaceId,
          fileName,
          storageKey: key,
          mimeType,
          sizeBytes: content.length,
          kind: mimeType.startsWith('image/') ? 'image' : 'file',
          createdAt: dateOrNow(row, 'createdAt'),
        });
        attachmentCount += 1;
      }

      // Bases
      for (const row of backup.bases ?? []) {
        const oldId = reqUuid(row, 'id');
        await tx.insert(bases).values({
          id: baseIdMap.get(oldId)!,
          workspaceId: ctx.workspaceId,
          name: reqString(row, 'name', 200).slice(0, 120) || 'Base',
          description: optString(row, 'description', '').slice(0, 1000),
          config: remapJson(jsonObject(row, 'config', {})),
          version: Math.max(1, num(row, 'version', 1)),
          createdAt: dateOrNow(row, 'createdAt'),
          updatedAt: dateOrNow(row, 'updatedAt'),
        });
      }

      // Canvas assets + canvases
      for (const row of assetRows) {
        const oldId = reqUuid(row, 'id');
        const newId = assetIdMap.get(oldId);
        if (!newId) continue;
        const content = decodeBase64(row.contentBase64);
        if (!content) continue;
        const fileName = reqString(row, 'fileName', 300).slice(0, 300) || 'image';
        const mimeType = optString(row, 'mimeType', 'image/png').slice(0, 120) || 'image/png';
        const key = storageKeyFor(ctx.workspaceId, 'canvas', fileName);
        await storage.put(key, content, mimeType);
        writtenKeys.push(key);
        await tx.insert(canvasAssets).values({
          id: newId,
          workspaceId: ctx.workspaceId,
          fileName,
          storageKey: key,
          mimeType,
          sizeBytes: content.length,
          createdAt: dateOrNow(row, 'createdAt'),
        });
      }
      for (const row of backup.canvases ?? []) {
        const oldId = reqUuid(row, 'id');
        const data = remapJson(jsonObject(row, 'data', { cards: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }));
        await tx.insert(canvases).values({
          id: canvasIdMap.get(oldId)!,
          workspaceId: ctx.workspaceId,
          title: reqString(row, 'title', 200).slice(0, 120) || 'Canvas',
          data,
          version: Math.max(1, num(row, 'version', 1)),
          createdAt: dateOrNow(row, 'createdAt'),
          updatedAt: dateOrNow(row, 'updatedAt'),
        });
      }

      // Trash entries are restored after notes and folders exist so deleted items stay in trash.
      const trashedItems = new Set<string>();
      for (const row of backup.trashItems ?? []) {
        const itemType = row.itemType === 'folder' ? 'folder' : row.itemType === 'note' ? 'note' : null;
        if (!itemType) continue;
        const oldItemId = optUuid(row, 'itemId');
        if (!oldItemId) continue;
        const itemId = itemType === 'note' ? noteIdMap.get(oldItemId) : folderIdMap.get(oldItemId);
        if (!itemId) continue;
        const oldParent = optUuid(row, 'originalParentId');
        const originalParentId = oldParent ? (folderIdMap.get(oldParent) ?? null) : null;
        await tx
          .insert(trashItems)
          .values({
            workspaceId: ctx.workspaceId,
            itemType,
            itemId,
            name: optString(row, 'name', '').slice(0, 300) || 'Item',
            originalParentId,
            deletedAt: dateOrNow(row, 'deletedAt'),
          })
          .onConflictDoNothing();
        trashedItems.add(`${itemType}:${itemId}`);
      }
      // Backups made before trash items were included still keep soft-deleted notes/folders
      // reachable by rebuilding their trash entries.
      for (const row of noteRows) {
        if (!row.deletedAt) continue;
        const oldId = reqUuid(row, 'id');
        const itemId = noteIdMap.get(oldId);
        if (!itemId || trashedItems.has(`note:${itemId}`)) continue;
        const oldFolder = optUuid(row, 'folderId');
        await tx
          .insert(trashItems)
          .values({
            workspaceId: ctx.workspaceId,
            itemType: 'note',
            itemId,
            name: reqString(row, 'title', 400).slice(0, 300) || 'Item',
            originalParentId: oldFolder ? (folderIdMap.get(oldFolder) ?? null) : null,
            deletedAt: dateOrNow(row, 'deletedAt'),
          })
          .onConflictDoNothing();
        trashedItems.add(`note:${itemId}`);
      }
      for (const row of folderRows) {
        if (!row.deletedAt) continue;
        const oldId = reqUuid(row, 'id');
        const itemId = folderIdMap.get(oldId);
        if (!itemId || trashedItems.has(`folder:${itemId}`)) continue;
        const oldParent = optUuid(row, 'parentId');
        await tx
          .insert(trashItems)
          .values({
            workspaceId: ctx.workspaceId,
            itemType: 'folder',
            itemId,
            name: reqString(row, 'name', 200).slice(0, 300) || 'Item',
            originalParentId: oldParent ? (folderIdMap.get(oldParent) ?? null) : null,
            deletedAt: dateOrNow(row, 'deletedAt'),
          })
          .onConflictDoNothing();
        trashedItems.add(`folder:${itemId}`);
      }

      return {
        folders: folderRows.length,
        notes: noteRows.length,
        attachments: attachmentCount,
        versions: versionCount,
        bases: (backup.bases ?? []).length,
        canvases: (backup.canvases ?? []).length,
      };
    });

    // Remove old blobs only after a successful replace restore.
    if (replace && oldStorageKeys.length > 0) {
      const keep = new Set(writtenKeys);
      const removable = [...new Set(oldStorageKeys)].filter((key) => !keep.has(key) && !skippedWrites.has(key));
      await Promise.allSettled(removable.map((key) => storage.delete(key)));
    }
    return { mode: input.mode, restored: summary };
  } catch (error) {
    await Promise.allSettled(writtenKeys.map((key) => storage.delete(key)));
    throw error;
  }
}

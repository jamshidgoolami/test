import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../db/schema';
import {
  folders,
  notes,
  type FolderRow,
  type NoteRow,
} from '../db/schema';
import { AppError } from '../errors';
import type {
  AttachmentDTO,
  CalendarKind,
  FolderDTO,
  Locale,
  NoteSummaryDTO,
  TagDTO,
  UserSettingsDTO,
} from '../types';
import { attachmentUrl } from '../storage';

export type DbLike = PgDatabase<PgQueryResultHKT, typeof schema>;

export const TAG_PALETTE = [
  '#0f766e',
  '#2563eb',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#ca8a04',
  '#0891b2',
  '#4d7c0f',
  '#9333ea',
  '#b91c1c',
];

export function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function untitled(locale: Locale): string {
  return locale === 'fa' ? 'بدون عنوان' : 'Untitled';
}

export function dailyFolderName(locale: Locale): string {
  return locale === 'fa' ? 'یادداشت‌های روزانه' : 'Daily Notes';
}

export function inboxFolderName(locale: Locale): string {
  return locale === 'fa' ? 'یادداشت‌ها' : 'Notes';
}

export function copySuffix(locale: Locale): string {
  return locale === 'fa' ? 'کپی' : 'Copy';
}

export function formatDailyTitle(dateStr: string, locale: Locale, calendar: CalendarKind): string {
  const date = new Date(`${dateStr}T12:00:00.000Z`);
  const formatter = new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', {
    calendar: calendar === 'jalali' ? 'persian' : 'gregory',
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  const formatted = formatter.format(date);
  return locale === 'fa' ? `یادداشت روزانه — ${formatted}` : `Daily Note — ${formatted}`;
}

export function pickTagColor(index: number): string {
  return TAG_PALETTE[index % TAG_PALETTE.length];
}

export function sanitizeFileName(name: string): string {
  const base = (name || 'file').replace(/[\\/\0\r\n]/g, '_').trim();
  return base.slice(0, 180) || 'file';
}

export function folderDto(row: FolderRow): FolderDTO {
  return {
    id: row.id,
    parentId: row.parentId,
    name: row.name,
    pinned: row.pinned,
    sortOrder: row.sortOrder,
    systemKey: row.systemKey,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function noteSummaryDto(row: NoteRow, dailyDate: string | null = null): NoteSummaryDTO {
  return {
    id: row.id,
    folderId: row.folderId,
    title: row.title,
    pinned: row.pinned,
    favorite: row.favorite,
    icon: row.icon ?? null,
    coverUrl: row.coverUrl ?? null,
    remindAt: row.remindAt ? iso(row.remindAt) : null,
    sortOrder: row.sortOrder,
    version: row.version,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    dailyDate,
  };
}

export function tagDto(row: typeof schema.tags.$inferSelect, noteCount?: number): TagDTO {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    createdAt: iso(row.createdAt),
    ...(noteCount !== undefined ? { noteCount } : {}),
  };
}

export function attachmentDto(row: typeof schema.attachments.$inferSelect): AttachmentDTO {
  return {
    id: row.id,
    noteId: row.noteId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    kind: row.kind,
    url: attachmentUrl(row.id),
    createdAt: iso(row.createdAt),
  };
}

export const DEFAULT_SETTINGS: UserSettingsDTO = {
  locale: 'fa',
  calendar: 'jalali',
  theme: 'system',
  accentColor: 'teal',
  density: 'comfortable',
  fontFamily: 'vazirmatn',
  fontSize: 16,
  contentWidth: 768,
  editorModeDefault: 'edit',
  textDirection: 'auto',
  showToolbar: true,
  autosaveEnabled: true,
  autosaveDelay: 900,
  dateFormat: 'medium',
  versionRetentionCount: 50,
  versionRetentionDays: 0,
};

export function settingsToDto(row: typeof schema.userSettings.$inferSelect): UserSettingsDTO {
  return {
    locale: row.locale === 'en' ? 'en' : 'fa',
    calendar: row.calendar === 'gregorian' ? 'gregorian' : 'jalali',
    theme: row.theme === 'dark' || row.theme === 'system' ? row.theme : 'light',
    accentColor:
      row.accentColor === 'indigo' ||
      row.accentColor === 'rose' ||
      row.accentColor === 'amber' ||
      row.accentColor === 'emerald'
        ? row.accentColor
        : 'teal',
    density: row.density === 'compact' ? 'compact' : 'comfortable',
    fontFamily: row.fontFamily === 'inter' || row.fontFamily === 'system' ? row.fontFamily : 'vazirmatn',
    fontSize: clampInt(row.fontSize, 12, 24, DEFAULT_SETTINGS.fontSize),
    contentWidth: clampInt(row.contentWidth, 560, 1200, DEFAULT_SETTINGS.contentWidth),
    editorModeDefault:
      row.editorModeDefault === 'source' || row.editorModeDefault === 'read'
        ? row.editorModeDefault
        : 'edit',
    textDirection:
      row.textDirection === 'rtl' || row.textDirection === 'ltr' ? row.textDirection : 'auto',
    showToolbar: row.showToolbar !== false,
    autosaveEnabled: row.autosaveEnabled !== false,
    autosaveDelay: clampInt(row.autosaveDelay, 300, 5000, DEFAULT_SETTINGS.autosaveDelay),
    dateFormat:
      row.dateFormat === 'short' || row.dateFormat === 'long' ? row.dateFormat : 'medium',
    versionRetentionCount: clampInt(row.versionRetentionCount, 0, 1000, DEFAULT_SETTINGS.versionRetentionCount),
    versionRetentionDays: clampInt(row.versionRetentionDays, 0, 3650, DEFAULT_SETTINGS.versionRetentionDays),
  };
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Returns the next shared sort order among folders and notes under a parent. */
export async function nextSortOrder(
  client: DbLike,
  workspaceId: string,
  parentFolderId: string | null,
): Promise<number> {
  let max = 0;
  const folderRows = await client
    .select({ sortOrder: folders.sortOrder })
    .from(folders)
    .where(
      parentFolderId
        ? and(eq(folders.workspaceId, workspaceId), eq(folders.parentId, parentFolderId))
        : and(eq(folders.workspaceId, workspaceId), isNull(folders.parentId)),
    );
  for (const row of folderRows) max = Math.max(max, row.sortOrder);

  if (parentFolderId) {
    const noteRows = await client
      .select({ sortOrder: notes.sortOrder })
      .from(notes)
      .where(and(eq(notes.workspaceId, workspaceId), eq(notes.folderId, parentFolderId)));
    for (const row of noteRows) max = Math.max(max, row.sortOrder);
  }
  return max + 1000;
}

export async function ensureInboxFolder(
  client: DbLike,
  workspaceId: string,
  locale: Locale,
): Promise<FolderRow> {
  const [existing] = await client
    .select()
    .from(folders)
    .where(and(eq(folders.workspaceId, workspaceId), eq(folders.systemKey, 'inbox')))
    .limit(1);
  if (existing) {
    if (existing.deletedAt) {
      const [restored] = await client
        .update(folders)
        .set({ deletedAt: null, updatedAt: new Date() })
        .where(eq(folders.id, existing.id))
        .returning();
      return restored;
    }
    return existing;
  }
  const sortOrder = await nextSortOrder(client, workspaceId, null);
  const [created] = await client
    .insert(folders)
    .values({ workspaceId, parentId: null, name: inboxFolderName(locale), systemKey: 'inbox', sortOrder })
    .returning();
  return created;
}

export async function ensureDailyFolder(
  client: DbLike,
  workspaceId: string,
  locale: Locale,
): Promise<FolderRow> {
  const [existing] = await client
    .select()
    .from(folders)
    .where(and(eq(folders.workspaceId, workspaceId), eq(folders.systemKey, 'daily')))
    .limit(1);
  if (existing) {
    if (existing.deletedAt) {
      const [restored] = await client
        .update(folders)
        .set({ deletedAt: null, updatedAt: new Date() })
        .where(eq(folders.id, existing.id))
        .returning();
      return restored;
    }
    return existing;
  }
  const sortOrder = await nextSortOrder(client, workspaceId, null);
  const [created] = await client
    .insert(folders)
    .values({
      workspaceId,
      parentId: null,
      name: dailyFolderName(locale),
      systemKey: 'daily',
      sortOrder,
    })
    .returning();
  return created;
}

export async function requireActiveFolder(
  client: DbLike,
  workspaceId: string,
  folderId: string,
): Promise<FolderRow> {
  const [row] = await client
    .select()
    .from(folders)
    .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId), isNull(folders.deletedAt)))
    .limit(1);
  if (!row) throw new AppError('FOLDER_NOT_FOUND', 'Folder not found', 404);
  return row;
}

export async function requireActiveNote(
  client: DbLike,
  workspaceId: string,
  noteId: string,
): Promise<NoteRow> {
  const [row] = await client
    .select()
    .from(notes)
    .where(and(eq(notes.id, noteId), eq(notes.workspaceId, workspaceId), isNull(notes.deletedAt)))
    .limit(1);
  if (!row) throw new AppError('NOTE_NOT_FOUND', 'Note not found', 404);
  return row;
}

/** BFS over the folder hierarchy. Returns the root folder id plus every descendant id. */
export async function getSubtreeFolderIds(
  client: DbLike,
  workspaceId: string,
  rootId: string,
): Promise<string[]> {
  const all: string[] = [rootId];
  let frontier: string[] = [rootId];
  while (frontier.length > 0) {
    const rows = await client
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.workspaceId, workspaceId), inArray(folders.parentId, frontier)));
    const next = rows.map((row) => row.id).filter((id) => !all.includes(id));
    if (next.length === 0) break;
    all.push(...next);
    frontier = next;
  }
  return all;
}


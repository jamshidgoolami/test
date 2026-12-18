import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db';
import { attachments, type AttachmentRow } from '../db/schema';
import { AppError } from '../errors';
import { getStorage, storageKeyFor } from '../storage';
import { attachmentDto, requireActiveNote, sanitizeFileName } from './shared';
import type { AttachmentDTO, RoleContext } from '../types';

export const MAX_ATTACHMENT_BYTES =
  Math.max(1, Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB || 10)) * 1024 * 1024;

/** MIME types accepted for note attachments. Active content (HTML, SVG, JS) is rejected. */
export const ALLOWED_ATTACHMENT_TYPES: Record<string, string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'image/avif': ['avif'],
  'application/pdf': ['pdf'],
  'text/plain': ['txt', 'log'],
  'text/markdown': ['md', 'markdown'],
  'text/csv': ['csv'],
  'application/json': ['json'],
  'application/msword': ['doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.ms-excel': ['xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'application/vnd.ms-powerpoint': ['ppt'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/zip': ['zip'],
  'application/x-zip-compressed': ['zip'],
  'application/octet-stream': [],
};

export function validateAttachmentFile(input: { fileName: string; mimeType?: string; size: number }): string {
  if (input.size > MAX_ATTACHMENT_BYTES) {
    throw new AppError(
      'FILE_TOO_LARGE',
      `File is larger than the ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB limit`,
      413,
    );
  }
  const mimeType = (input.mimeType || 'application/octet-stream').toLowerCase().split(';')[0].trim();
  const ext = (input.fileName.split('.').pop() ?? '').toLowerCase();
  if (mimeType === 'application/octet-stream' && ext) {
    // Browsers sometimes send an empty MIME type; infer a safe type from the extension.
    const match = Object.entries(ALLOWED_ATTACHMENT_TYPES).find(([type, exts]) => type !== 'application/octet-stream' && exts.includes(ext));
    if (match && !['html', 'htm', 'svg', 'js', 'mjs', 'xhtml', 'exe', 'sh'].includes(ext)) {
      return match[0];
    }
  }
  const allowedExts = ALLOWED_ATTACHMENT_TYPES[mimeType];
  if (!allowedExts) {
    throw new AppError('FILE_TYPE_NOT_ALLOWED', 'This file type is not allowed', 415);
  }
  if (allowedExts.length > 0 && ext && !allowedExts.includes(ext)) {
    throw new AppError('FILE_TYPE_NOT_ALLOWED', 'The file extension does not match its type', 415);
  }
  if (['html', 'htm', 'svg', 'js', 'mjs', 'xhtml', 'exe', 'sh', 'bat', 'cmd'].includes(ext)) {
    throw new AppError('FILE_TYPE_NOT_ALLOWED', 'This file type is not allowed', 415);
  }
  return mimeType;
}

export async function createAttachment(
  ctx: RoleContext,
  noteId: string,
  input: { fileName: string; mimeType?: string; data: Buffer },
): Promise<AttachmentDTO> {
  await requireActiveNote(db, ctx.workspaceId, noteId);
  if (!input.data || input.data.length === 0) {
    throw new AppError('FILE_EMPTY', 'File is empty', 422);
  }
  if (input.data.length > MAX_ATTACHMENT_BYTES) {
    throw new AppError(
      'FILE_TOO_LARGE',
      `File is larger than the ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB limit`,
      413,
    );
  }
  const fileName = sanitizeFileName(input.fileName);
  const mimeType = validateAttachmentFile({ fileName, mimeType: input.mimeType, size: input.data.length });
  const kind: AttachmentRow['kind'] = mimeType.startsWith('image/') ? 'image' : 'file';
  const storage = getStorage();
  const key = storageKeyFor(ctx.workspaceId, noteId, fileName);

  await storage.put(key, input.data, mimeType);
  try {
    const [row] = await db
      .insert(attachments)
      .values({
        noteId,
        workspaceId: ctx.workspaceId,
        fileName,
        storageKey: key,
        mimeType,
        sizeBytes: input.data.length,
        kind,
      })
      .returning();
    return attachmentDto(row);
  } catch (error) {
    await storage.delete(key).catch(() => undefined);
    throw error;
  }
}

export async function getAttachmentWithContent(
  ctx: RoleContext,
  attachmentId: string,
): Promise<{ row: AttachmentRow; data: Buffer }> {
  const [row] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!row) throw new AppError('ATTACHMENT_NOT_FOUND', 'Attachment not found', 404);
  const data = await getStorage().get(row.storageKey);
  return { row, data };
}

export async function deleteAttachment(ctx: RoleContext, attachmentId: string): Promise<void> {
  const [row] = await db
    .select({ id: attachments.id, storageKey: attachments.storageKey, noteId: attachments.noteId })
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!row) throw new AppError('ATTACHMENT_NOT_FOUND', 'Attachment not found', 404);
  await requireActiveNote(db, ctx.workspaceId, row.noteId);
  await db.delete(attachments).where(eq(attachments.id, attachmentId));
  await getStorage()
    .delete(row.storageKey)
    .catch((error) => console.error('[attachments] Could not delete stored file', error));
}

export async function listAttachments(ctx: RoleContext, noteId: string): Promise<AttachmentDTO[]> {
  await requireActiveNote(db, ctx.workspaceId, noteId);
  const rows = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.noteId, noteId), eq(attachments.workspaceId, ctx.workspaceId)))
    .orderBy(desc(attachments.createdAt));
  return rows.map(attachmentDto);
}

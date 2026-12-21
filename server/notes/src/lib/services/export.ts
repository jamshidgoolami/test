import JSZip from 'jszip';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db';
import { attachments, folders, notes } from '../db/schema';
import { AppError } from '../errors';
import { getStorage } from '../storage';
import { buildDocx } from './docx-export';
import { collectAttachmentIds, type ExportAttachment } from './export-doc';
import { buildPdf } from './pdf-export';
import { getNote } from './notes';
import type { RoleContext } from '../types';

export type ExportFormat = 'md' | 'docx' | 'pdf' | 'html';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function footnoteTexts(html: string): string[] {
  const list: string[] = [];
  const re = /data-footnote="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    try {
      list.push(match[1]);
    } catch {
      list.push('');
    }
  }
  return list;
}

/** Self-contained HTML document for a single note (used for export and print). */
export function renderNoteHtml(note: {
  title: string;
  contentHtml: string;
  icon?: string | null;
  tags?: Array<{ name: string }>;
  locale: RoleContext['locale'];
}): string {
  const footnotes = footnoteTexts(note.contentHtml);
  const footnotesHtml = footnotes.length
    ? `<section class="footnotes"><hr /><ol>${footnotes
        .map((text) => `<li>${escapeHtml(text)}</li>`)
        .join('')}</ol></section>`
    : '';
  const iconText = note.icon && !note.icon.startsWith('lucide:') ? note.icon : '';
  const lang = note.locale === 'fa' ? 'fa' : 'en';
  const dir = note.locale === 'fa' ? 'rtl' : 'ltr';
  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(note.title)}</title>
<style>
  :root { color-scheme: light; }
  body { font-family: Vazirmatn, Tahoma, Arial, sans-serif; line-height: 1.9; margin: 0 auto; max-width: 820px; padding: 40px 24px; color: #1f2937; background: #fff; }
  h1 { font-size: 1.8rem; margin: 0 0 1rem; }
  img { max-width: 100%; height: auto; border-radius: 8px; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
  th, td { border: 1px solid #d1d5db; padding: 6px 10px; }
  blockquote { border-inline-start: 3px solid #0f766e; margin: 1rem 0; padding-inline-start: 1rem; color: #4b5563; }
  pre { direction: ltr; text-align: left; background: #0f172a; color: #e2e8f0; padding: 12px 14px; border-radius: 8px; overflow: auto; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .footnote-ref { font-size: 0.75em; vertical-align: super; }
  .footnote-ref::after { counter-increment: footnote; content: counter(footnote); }
  body { counter-reset: footnote; }
  .footnotes { margin-top: 2rem; font-size: 0.9em; color: #4b5563; }
  details { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 12px; margin: 0.75rem 0; }
  summary { cursor: pointer; font-weight: 600; }
  sup.footnote-ref { color: #0f766e; }
  @media print { body { padding: 0; max-width: none; } }
</style>
</head>
<body>
<article>
<h1>${iconText ? `${escapeHtml(iconText)} ` : ''}${escapeHtml(note.title)}</h1>
${note.contentHtml}
${footnotesHtml}
</article>
</body>
</html>`;
}

function safeZipName(value: string): string {
  return (value || 'note').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'note';
}

async function loadExportAttachments(
  ctx: RoleContext,
  noteId: string,
  attachmentIds: string[],
): Promise<ExportAttachment[]> {
  if (attachmentIds.length === 0) return [];
  const rows = await db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.noteId, noteId),
        eq(attachments.workspaceId, ctx.workspaceId),
        inArray(attachments.id, attachmentIds),
      ),
    );
  const storage = getStorage();
  const result: ExportAttachment[] = [];
  for (const row of rows) {
    try {
      const data = await storage.get(row.storageKey);
      result.push({ id: row.id, fileName: row.fileName, mimeType: row.mimeType, data });
    } catch {
      // Missing blob: export continues and renders the image alt text instead.
    }
  }
  return result;
}

export function safeExportFileName(title: string, extension: string): string {
  const base = (title || 'note')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'note';
  return `${base}.${extension}`;
}

export async function exportNote(
  ctx: RoleContext,
  noteId: string,
  format: ExportFormat,
): Promise<{ buffer: Buffer; fileName: string; contentType: string; warnings: string[] }> {
  const note = await getNote(ctx, noteId);
  if (format === 'md') {
    const body = `# ${note.title}\n\n${note.contentMarkdown}\n`;
    return {
      buffer: Buffer.from(body, 'utf8'),
      fileName: safeExportFileName(note.title, 'md'),
      contentType: 'text/markdown; charset=utf-8',
      warnings: [],
    };
  }

  if (format === 'html') {
    const html = renderNoteHtml({ ...note, locale: ctx.locale });
    return {
      buffer: Buffer.from(html, 'utf8'),
      fileName: safeExportFileName(note.title, 'html'),
      contentType: 'text/html; charset=utf-8',
      warnings: [],
    };
  }

  if (note.contentJson.content && note.contentJson.content.length === 0) {
    throw new AppError('NOTE_EMPTY', 'This note has no content to export', 422);
  }

  const attachmentIds = collectAttachmentIds(note.contentJson);
  const exportAttachments = await loadExportAttachments(ctx, noteId, attachmentIds);

  if (format === 'docx') {
    const { buffer, warnings } = await buildDocx({
      title: note.title,
      doc: note.contentJson,
      attachments: exportAttachments,
      locale: ctx.locale,
    });
    return {
      buffer,
      fileName: safeExportFileName(note.title, 'docx'),
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      warnings,
    };
  }

  const buffer = await buildPdf({
    title: note.title,
    doc: note.contentJson,
    attachments: exportAttachments,
    locale: ctx.locale,
  });
  const warnings: string[] = [];
  for (const id of attachmentIds) {
    const found = exportAttachments.find((item) => item.id === id);
    if (!found) warnings.push('image-not-embedded');
  }
  return {
    buffer,
    fileName: safeExportFileName(note.title, 'pdf'),
    contentType: 'application/pdf',
    warnings,
  };
}

export async function exportWorkspaceZip(ctx: RoleContext): Promise<Buffer> {
  const [folderRows, noteRows] = await Promise.all([
    db.select().from(folders).where(and(eq(folders.workspaceId, ctx.workspaceId), isNull(folders.deletedAt))),
    db.select().from(notes).where(and(eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt))).orderBy(asc(notes.sortOrder)),
  ]);
  const folderMap = new Map(folderRows.map((row) => [row.id, row]));
  const pathFor = (folderId: string): string[] => {
    const names: string[] = [];
    const seen = new Set<string>();
    let current = folderMap.get(folderId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(safeZipName(current.name));
      current = current.parentId ? folderMap.get(current.parentId) : undefined;
    }
    return names;
  };
  const zip = new JSZip();
  const used = new Set<string>();
  for (const note of noteRows) {
    const dir = pathFor(note.folderId).join('/');
    let base = safeZipName(note.title);
    let mdFull = `${dir ? `${dir}/` : ''}${base}.md`;
    let counter = 2;
    while (used.has(mdFull)) {
      mdFull = `${dir ? `${dir}/` : ''}${base}-${counter}.md`;
      counter += 1;
    }
    used.add(mdFull);
    const stem = mdFull.replace(/\.md$/i, '');
    zip.file(mdFull, `# ${note.title}\n\n${note.contentMarkdown}\n`);
    zip.file(
      `${stem}.html`,
      renderNoteHtml({
        title: note.title,
        contentHtml: note.contentHtml,
        icon: note.icon,
        locale: ctx.locale,
      }),
    );
  }
  const attRows = await db.select().from(attachments).where(eq(attachments.workspaceId, ctx.workspaceId));
  const storage = getStorage();
  const attNames = new Set<string>();
  for (const row of attRows) {
    try {
      const data = await storage.get(row.storageKey);
      let name = safeZipName(row.fileName);
      let full = `attachments/${name}`;
      let count = 2;
      while (attNames.has(full)) {
        const dot = name.lastIndexOf('.');
        const nextName = dot > 0 ? `${name.slice(0, dot)}-${count}${name.slice(dot)}` : `${name}-${count}`;
        full = `attachments/${nextName}`;
        count += 1;
      }
      attNames.add(full);
      zip.file(full, data);
    } catch {
      // Missing blob: skip in archive.
    }
  }
  zip.file(
    'README.txt',
    'Negar workspace export\nEach note is available as Markdown and HTML. Attachment files are in the attachments folder.\n',
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function exportNotesZip(
  ctx: RoleContext,
  noteIds: string[],
  format: 'md' | 'html',
): Promise<Buffer> {
  const zip = new JSZip();
  const used = new Set<string>();
  const storage = getStorage();
  for (const id of [...new Set(noteIds)].slice(0, 500)) {
    let note;
    try {
      note = await getNote(ctx, id);
    } catch {
      continue;
    }
    let name = safeZipName(note.title);
    let file = `${name}.${format}`;
    let count = 2;
    while (used.has(file)) {
      file = `${name}-${count}.${format}`;
      count += 1;
    }
    used.add(file);
    const attRows = await db
      .select()
      .from(attachments)
      .where(and(eq(attachments.noteId, id), eq(attachments.workspaceId, ctx.workspaceId)));
    const attMap = new Map<string, string>();
    for (const row of attRows) {
      const attName = `${row.id.slice(0, 8)}-${safeZipName(row.fileName)}`;
      attMap.set(row.id, attName);
      try {
        zip.file(`attachments/${attName}`, await storage.get(row.storageKey));
      } catch {
        // Missing blob.
      }
    }
    if (format === 'html') {
      let html = renderNoteHtml({ ...note, locale: ctx.locale });
      for (const [attId, attName] of attMap) {
        html = html.split(`/api/negar/attachments/${attId}/content`).join(`attachments/${attName}`);
      }
      zip.file(file, html);
    } else {
      let md = `# ${note.title}\n\n${note.contentMarkdown}\n`;
      for (const [attId, attName] of attMap) {
        md = md.split(`/api/negar/attachments/${attId}/content`).join(`attachments/${attName}`);
      }
      zip.file(file, md);
    }
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export function contentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${asciiFallback || 'note'}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

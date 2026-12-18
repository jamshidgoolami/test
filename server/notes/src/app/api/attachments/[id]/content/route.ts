import { fail } from '../../../../../lib/api';
import { getAttachmentWithContent } from '../../../../../lib/services/attachments';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INLINE_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const attachmentId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const { row, data } = await getAttachmentWithContent(ctx, attachmentId);
    const url = new URL(request.url);
    const forceDownload = url.searchParams.get('download') === '1';
    const inline = !forceDownload && (INLINE_IMAGE_TYPES.has(row.mimeType) || row.mimeType === 'application/pdf');
    const encoded = encodeURIComponent(row.fileName);
    const asciiName = row.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'file';
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': inline ? row.mimeType : 'application/octet-stream',
        'Content-Length': String(data.length),
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encoded}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (error) {
    return fail(error);
  }
}

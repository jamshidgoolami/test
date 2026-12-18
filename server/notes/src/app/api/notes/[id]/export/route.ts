import { fail } from '../../../../../lib/api';
import { AppError } from '../../../../../lib/errors';
import { contentDisposition, exportNote, type ExportFormat } from '../../../../../lib/services/export';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const url = new URL(request.url);
    const formatParam = (url.searchParams.get('format') || 'md').toLowerCase();
    if (formatParam !== 'md' && formatParam !== 'docx' && formatParam !== 'pdf' && formatParam !== 'html') {
      throw new AppError('VALIDATION_ERROR', 'format must be md, docx, pdf or html', 422);
    }
    const ctx = await getDefaultContext();
    const { buffer, fileName, contentType, warnings } = await exportNote(ctx, noteId, formatParam as ExportFormat);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': contentDisposition(fileName),
        'Content-Length': String(buffer.length),
        'Cache-Control': 'no-store',
        'X-Export-Warnings': warnings.length > 0 ? encodeURIComponent(JSON.stringify([...new Set(warnings)])) : '',
        'Access-Control-Expose-Headers': 'X-Export-Warnings, Content-Disposition',
      },
    });
  } catch (error) {
    return fail(error);
  }
}

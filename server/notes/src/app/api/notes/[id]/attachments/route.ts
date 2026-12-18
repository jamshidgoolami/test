import { handleApi, ok } from '../../../../../lib/api';
import { AppError } from '../../../../../lib/errors';
import {
  createAttachment,
  listAttachments,
  MAX_ATTACHMENT_BYTES,
} from '../../../../../lib/services/attachments';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const attachments = await listAttachments(ctx, noteId);
    return ok({ attachments });
  });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError('VALIDATION_ERROR', 'Request must contain multipart form data', 422);
    }
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      throw new AppError('VALIDATION_ERROR', 'A file field is required', 422);
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new AppError('FILE_TOO_LARGE', 'File is larger than the 10 MB limit', 413);
    }
    const data = Buffer.from(await file.arrayBuffer());
    const attachment = await createAttachment(ctx, noteId, {
      fileName: file.name || 'file',
      mimeType: file.type || 'application/octet-stream',
      data,
    });
    return ok({ attachment }, 201);
  });
}

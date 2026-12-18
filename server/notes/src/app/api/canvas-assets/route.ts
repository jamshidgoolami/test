import { handleApi, ok } from '../../../lib/api';
import { AppError } from '../../../lib/errors';
import { createCanvasAsset, MAX_CANVAS_ASSET_BYTES } from '../../../lib/services/canvases';
import { getDefaultContext } from '../../../lib/services/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handleApi(async () => {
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
    if (file.size > MAX_CANVAS_ASSET_BYTES) {
      throw new AppError('FILE_TOO_LARGE', 'Image is larger than the 10 MB limit', 413);
    }
    const data = Buffer.from(await file.arrayBuffer());
    const asset = await createCanvasAsset(ctx, {
      fileName: file.name || 'image',
      mimeType: file.type || 'application/octet-stream',
      data,
    });
    return ok({ asset }, 201);
  });
}

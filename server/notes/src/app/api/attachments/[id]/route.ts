import { handleApi, ok } from '../../../../lib/api';
import { deleteAttachment } from '../../../../lib/services/attachments';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const attachmentId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deleteAttachment(ctx, attachmentId);
    return ok({ ok: true });
  });
}

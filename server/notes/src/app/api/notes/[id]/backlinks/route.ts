import { handleApi, ok } from '../../../../../lib/api';
import { listBacklinks } from '../../../../../lib/services/notes';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const backlinks = await listBacklinks(ctx, noteId);
    return ok({ backlinks });
  });
}

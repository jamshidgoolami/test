import { handleApi, ok } from '../../../../../lib/api';
import { duplicateNote } from '../../../../../lib/services/notes';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const note = await duplicateNote(ctx, noteId);
    return ok({ note }, 201);
  });
}

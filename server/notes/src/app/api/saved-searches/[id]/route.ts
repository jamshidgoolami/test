import { handleApi, ok } from '../../../../lib/api';
import { deleteSavedSearch } from '../../../../lib/services/saved-searches';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const searchId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deleteSavedSearch(ctx, searchId);
    return ok({ ok: true });
  });
}

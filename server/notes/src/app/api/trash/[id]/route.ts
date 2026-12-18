import { handleApi, ok } from '../../../../lib/api';
import { permanentDeleteTrashItem, restoreTrashItem } from '../../../../lib/services/trash';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const trashId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const restored = await restoreTrashItem(ctx, trashId);
    return ok({ ok: true, restored });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const trashId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await permanentDeleteTrashItem(ctx, trashId);
    return ok({ ok: true });
  });
}

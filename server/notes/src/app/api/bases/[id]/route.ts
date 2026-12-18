import { handleApi, ok, readJson } from '../../../../lib/api';
import { deleteBase, getBaseWithRows, updateBase } from '../../../../lib/services/bases';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, updateBaseSchema, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const baseId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const { base, rows } = await getBaseWithRows(ctx, baseId);
    return ok({ base, rows });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const baseId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updateBaseSchema, await readJson(request));
    const base = await updateBase(ctx, baseId, input);
    return ok({ base });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const baseId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deleteBase(ctx, baseId);
    return ok({ ok: true });
  });
}

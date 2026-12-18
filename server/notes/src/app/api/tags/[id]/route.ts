import { handleApi, ok, readJson } from '../../../../lib/api';
import { deleteTag, updateTag } from '../../../../lib/services/tags';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, updateTagSchema, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const tagId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updateTagSchema, await readJson(request));
    const tag = await updateTag(ctx, tagId, input);
    return ok({ tag });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const tagId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deleteTag(ctx, tagId);
    return ok({ ok: true });
  });
}

import { handleApi, ok, readJson } from '../../../../lib/api';
import { deletePropertyDefinition, updatePropertyDefinition } from '../../../../lib/services/properties';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, updatePropertyDefinitionSchema, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const definitionId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updatePropertyDefinitionSchema, await readJson(request));
    const definition = await updatePropertyDefinition(ctx, definitionId, input);
    return ok({ definition });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const definitionId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deletePropertyDefinition(ctx, definitionId);
    return ok({ ok: true });
  });
}

import { handleApi, ok, readJson } from '../../../../lib/api';
import { deleteTemplate, updateTemplate } from '../../../../lib/services/templates';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, updateTemplateSchema, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const templateId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updateTemplateSchema, await readJson(request));
    const template = await updateTemplate(ctx, templateId, input);
    return ok({ template });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const templateId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deleteTemplate(ctx, templateId);
    return ok({ ok: true });
  });
}

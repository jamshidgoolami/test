import { handleApi, ok, readJson } from '../../../lib/api';
import { createTemplate, listTemplates } from '../../../lib/services/templates';
import { getDefaultContext } from '../../../lib/services/workspace';
import { createTemplateSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const templates = await listTemplates(ctx);
    return ok({ templates });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(createTemplateSchema, await readJson(request));
    const template = await createTemplate(ctx, input);
    return ok({ template }, 201);
  });
}

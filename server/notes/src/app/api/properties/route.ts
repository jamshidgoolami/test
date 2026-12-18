import { handleApi, ok, readJson } from '../../../lib/api';
import { createPropertyDefinition, listPropertyDefinitions } from '../../../lib/services/properties';
import { getDefaultContext } from '../../../lib/services/workspace';
import { createPropertyDefinitionSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const definitions = await listPropertyDefinitions(ctx);
    return ok({ definitions });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(createPropertyDefinitionSchema, await readJson(request));
    const definition = await createPropertyDefinition(ctx, input);
    return ok({ definition }, 201);
  });
}

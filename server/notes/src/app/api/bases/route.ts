import { handleApi, ok, readJson } from '../../../lib/api';
import { createBase, listBases } from '../../../lib/services/bases';
import { getDefaultContext } from '../../../lib/services/workspace';
import { createBaseSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const bases = await listBases(ctx);
    return ok({ bases });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(createBaseSchema, await readJson(request));
    const base = await createBase(ctx, input);
    return ok({ base }, 201);
  });
}

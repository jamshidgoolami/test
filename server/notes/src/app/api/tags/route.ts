import { handleApi, ok, readJson } from '../../../lib/api';
import { createTag, listTags } from '../../../lib/services/tags';
import { getDefaultContext } from '../../../lib/services/workspace';
import { createTagSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const tags = await listTags(ctx);
    return ok({ tags });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(createTagSchema, await readJson(request));
    const tag = await createTag(ctx, input);
    return ok({ tag }, 201);
  });
}

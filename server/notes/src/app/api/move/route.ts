import { handleApi, ok, readJson } from '../../../lib/api';
import { moveNode } from '../../../lib/services/tree';
import { getDefaultContext } from '../../../lib/services/workspace';
import { moveSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(moveSchema, await readJson(request));
    const result = await moveNode(ctx, input);
    return ok(result);
  });
}

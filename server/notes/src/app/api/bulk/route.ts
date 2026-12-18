import { handleApi, ok, readJson } from '../../../lib/api';
import { runBulkAction } from '../../../lib/services/bulk';
import { getDefaultContext } from '../../../lib/services/workspace';
import { bulkActionSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(bulkActionSchema, await readJson(request));
    const result = await runBulkAction(ctx, input.noteIds, input.action);
    return ok(result);
  });
}

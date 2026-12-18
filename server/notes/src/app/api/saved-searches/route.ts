import { handleApi, ok, readJson } from '../../../lib/api';
import { listSavedSearches, saveSearch } from '../../../lib/services/saved-searches';
import { getDefaultContext } from '../../../lib/services/workspace';
import { parseOrThrow, saveSearchSchema } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const searches = await listSavedSearches(ctx);
    return ok({ searches });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(saveSearchSchema, await readJson(request));
    const search = await saveSearch(ctx, input);
    return ok({ search }, 201);
  });
}

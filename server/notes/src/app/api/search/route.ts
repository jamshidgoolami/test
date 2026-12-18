import { handleApi, ok } from '../../../lib/api';
import { searchNotes } from '../../../lib/services/notes';
import { getDefaultContext } from '../../../lib/services/workspace';
import { searchParamsFromUrl, searchParamsToOptions } from '../../../lib/search-params';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return handleApi(async () => {
    const url = new URL(request.url);
    const params = searchParamsFromUrl(url);
    const ctx = await getDefaultContext();
    const started = performance.now();
    const notes = await searchNotes(ctx, searchParamsToOptions(params));
    return ok({ notes, tookMs: Math.round((performance.now() - started) * 10) / 10 });
  });
}

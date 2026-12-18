import { handleApi, ok, readJson } from '../../../lib/api';
import { AppError } from '../../../lib/errors';
import { createNote, searchNotes } from '../../../lib/services/notes';
import { getDefaultContext } from '../../../lib/services/workspace';
import { createNoteSchema, parseOrThrow } from '../../../lib/validation/schemas';
import { searchParamsFromUrl, searchParamsToOptions } from '../../../lib/search-params';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return handleApi(async () => {
    const url = new URL(request.url);
    const params = searchParamsFromUrl(url);
    const ctx = await getDefaultContext();
    const results = await searchNotes(ctx, searchParamsToOptions(params));
    return ok({ notes: results });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(createNoteSchema, await readJson(request));
    try {
      const note = await createNote(ctx, input);
      return ok({ note }, 201);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw error;
    }
  });
}

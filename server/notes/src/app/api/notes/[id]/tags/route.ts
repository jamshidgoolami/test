import { handleApi, ok, readJson } from '../../../../../lib/api';
import { setNoteTags } from '../../../../../lib/services/tags';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { parseOrThrow, setNoteTagsSchema, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(setNoteTagsSchema, await readJson(request));
    const tags = await setNoteTags(ctx, noteId, input.tagIds);
    return ok({ tags });
  });
}

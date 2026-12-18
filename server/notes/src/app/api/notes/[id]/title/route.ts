import { handleApi, ok, readJson } from '../../../../../lib/api';
import { updateNoteTitle } from '../../../../../lib/services/notes';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { parseOrThrow, updateNoteTitleSchema, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updateNoteTitleSchema, await readJson(request));
    const note = await updateNoteTitle(ctx, noteId, input);
    return ok({ note });
  });
}

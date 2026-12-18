import { handleApi, ok, readJson } from '../../../../../lib/api';
import { setNoteFlags } from '../../../../../lib/services/notes';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { noteMetaSchema, parseOrThrow, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(noteMetaSchema, await readJson(request));
    const flags = await setNoteFlags(ctx, noteId, input);
    return ok(flags);
  });
}

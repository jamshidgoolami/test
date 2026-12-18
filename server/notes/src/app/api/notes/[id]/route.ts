import { handleApi, ok, readJson } from '../../../../lib/api';
import { getNote, saveNote, softDeleteNote } from '../../../../lib/services/notes';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, saveNoteSchema, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const note = await getNote(ctx, noteId);
    return ok({ note });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(saveNoteSchema, await readJson(request));
    const note = await saveNote(ctx, noteId, input);
    return ok({ note });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await softDeleteNote(ctx, noteId);
    return ok({ ok: true });
  });
}

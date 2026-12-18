import { handleApi, ok } from '../../../../../../lib/api';
import { getNoteVersion, restoreNoteVersion } from '../../../../../../lib/services/notes';
import { getDefaultContext } from '../../../../../../lib/services/workspace';
import { parseOrThrow, uuidSchema } from '../../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; versionId: string }> },
) {
  return handleApi(async () => {
    const { id, versionId } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const versionUuid = parseOrThrow(uuidSchema, versionId);
    const ctx = await getDefaultContext();
    const version = await getNoteVersion(ctx, noteId, versionUuid);
    return ok({ version });
  });
}

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; versionId: string }> },
) {
  return handleApi(async () => {
    const { id, versionId } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const versionUuid = parseOrThrow(uuidSchema, versionId);
    const ctx = await getDefaultContext();
    const note = await restoreNoteVersion(ctx, noteId, versionUuid);
    return ok({ note });
  });
}

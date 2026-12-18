import { handleApi, ok, readJson } from '../../../../lib/api';
import { deleteFolder, updateFolder } from '../../../../lib/services/folders';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, updateFolderSchema, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const folderId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updateFolderSchema, await readJson(request));
    const folder = await updateFolder(ctx, folderId, input);
    return ok({ folder });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const folderId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deleteFolder(ctx, folderId);
    return ok({ ok: true });
  });
}

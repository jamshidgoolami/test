import { handleApi, ok, readJson } from '../../../lib/api';
import { createFolder } from '../../../lib/services/folders';
import { getDefaultContext, getWorkspaceSnapshot } from '../../../lib/services/workspace';
import { createFolderSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const snapshot = await getWorkspaceSnapshot(ctx);
    return ok({ folders: snapshot.folders });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(createFolderSchema, await readJson(request));
    const folder = await createFolder(ctx, input);
    return ok({ folder }, 201);
  });
}

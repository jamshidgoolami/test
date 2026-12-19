import { handleApi, ok } from '../../../lib/api';
import { getDefaultContext, getWorkspaceSnapshot } from '../../../lib/services/workspace';
import { getNotesIdentity, notesCapabilities } from '../../../lib/request-context';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const snapshot = await getWorkspaceSnapshot(ctx);
    const capabilities = notesCapabilities(getNotesIdentity());
    return ok({ ...snapshot, permissions: capabilities });
  });
}

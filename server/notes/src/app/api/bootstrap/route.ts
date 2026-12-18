import { handleApi, ok } from '../../../lib/api';
import { getDefaultContext, getWorkspaceSnapshot } from '../../../lib/services/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const snapshot = await getWorkspaceSnapshot(ctx);
    return ok(snapshot);
  });
}

import { handleApi, ok } from '../../../lib/api';
import { emptyTrash, listTrash } from '../../../lib/services/trash';
import { getDefaultContext } from '../../../lib/services/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const items = await listTrash(ctx);
    return ok({ items });
  });
}

export async function DELETE() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const result = await emptyTrash(ctx);
    return ok(result);
  });
}

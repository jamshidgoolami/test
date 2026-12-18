import { handleApi, ok, readJson } from '../../../../lib/api';
import { restoreBackup } from '../../../../lib/services/backup';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, restoreBackupSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(restoreBackupSchema, await readJson(request));
    const result = await restoreBackup(ctx, input as unknown as Parameters<typeof restoreBackup>[1]);
    return ok(result);
  });
}

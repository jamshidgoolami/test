import { fail } from '../../../lib/api';
import { createBackup } from '../../../lib/services/backup';
import { getDefaultContext } from '../../../lib/services/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const ctx = await getDefaultContext();
    const backup = await createBackup(ctx);
    const body = JSON.stringify(backup);
    const stamp = new Date().toISOString().slice(0, 10);
    const encoded = encodeURIComponent(`negar-backup-${stamp}.json`);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="negar-backup-${stamp}.json"; filename*=UTF-8''${encoded}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return fail(error);
  }
}

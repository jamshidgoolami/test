import { fail } from '../../../../lib/api';
import { exportWorkspaceZip } from '../../../../lib/services/export';
import { getDefaultContext } from '../../../../lib/services/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const ctx = await getDefaultContext();
    const zip = await exportWorkspaceZip(ctx);
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="negar-workspace-${stamp}.zip"`,
        'Content-Length': String(zip.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return fail(error);
  }
}

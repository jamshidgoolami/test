import { fail } from '../../../../lib/api';
import { exportAllMarkdownZip } from '../../../../lib/services/backup';
import { getDefaultContext } from '../../../../lib/services/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const ctx = await getDefaultContext();
    const zip = await exportAllMarkdownZip(ctx);
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="negar-markdown-${stamp}.zip"`,
        'Content-Length': String(zip.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return fail(error);
  }
}

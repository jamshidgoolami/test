import { fail } from '../../../../lib/api';
import { exportNotesZip } from '../../../../lib/services/export';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { readJson } from '../../../../lib/api';
import { exportNotesSchema, parseOrThrow } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(exportNotesSchema, await readJson(request));
    const zip = await exportNotesZip(ctx, input.noteIds, input.format);
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="negar-notes-${stamp}.zip"`,
        'Content-Length': String(zip.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return fail(error);
  }
}

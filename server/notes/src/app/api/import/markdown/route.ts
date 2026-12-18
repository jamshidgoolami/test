import { handleApi, ok, readJson } from '../../../../lib/api';
import { importMarkdownNote } from '../../../../lib/services/backup';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { importMarkdownSchema, parseOrThrow } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Creates one note from a Markdown file that was converted to editor JSON on the client. */
export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(importMarkdownSchema, await readJson(request));
    const note = await importMarkdownNote(ctx, input);
    return ok({ note }, 201);
  });
}

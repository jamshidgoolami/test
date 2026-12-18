import { handleApi, ok, readJson } from '../../../../lib/api';
import { importMarkdownBatch } from '../../../../lib/services/backup';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { importBatchSchema, parseOrThrow } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(importBatchSchema, await readJson(request));
    const result = await importMarkdownBatch(ctx, input.entries, input.preserveFolders);
    return ok(result, 201);
  });
}

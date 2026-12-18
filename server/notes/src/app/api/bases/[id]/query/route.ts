import { z } from 'zod';
import { handleApi, ok, readJson } from '../../../../../lib/api';
import { queryBaseRows } from '../../../../../lib/services/bases';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { baseConfigSchema, parseOrThrow, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({ config: baseConfigSchema.partial().optional() }).optional();

/** Re-runs a Base with an unsaved draft configuration (used while editing filters). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const raw = await readJson(request).catch(() => undefined);
    const input = parseOrThrow(bodySchema, raw ?? {});
    const rows = await queryBaseRows(ctx, input?.config);
    return ok({ rows });
  });
}

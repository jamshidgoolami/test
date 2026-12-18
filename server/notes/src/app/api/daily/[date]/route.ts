import { handleApi, ok } from '../../../../lib/api';
import { ensureDailyNote } from '../../../../lib/services/daily';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { dateParamSchema, parseOrThrow } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function ensure(context: { params: Promise<{ date: string }> }) {
  const { date } = await context.params;
  const validDate = parseOrThrow(dateParamSchema, date);
  const ctx = await getDefaultContext();
  const result = await ensureDailyNote(ctx, validDate);
  return ok(result, result.created ? 201 : 200);
}

// GET and POST both ensure the daily note; POST is used by the UI.
export async function GET(_request: Request, context: { params: Promise<{ date: string }> }) {
  return handleApi(() => ensure(context));
}

export async function POST(_request: Request, context: { params: Promise<{ date: string }> }) {
  return handleApi(() => ensure(context));
}

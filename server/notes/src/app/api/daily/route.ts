import { handleApi, ok } from '../../../lib/api';
import { AppError } from '../../../lib/errors';
import { listDailyRange } from '../../../lib/services/daily';
import { getDefaultContext } from '../../../lib/services/workspace';
import { dailyRangeSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return handleApi(async () => {
    const url = new URL(request.url);
    const input = parseOrThrow(dailyRangeSchema, {
      from: url.searchParams.get('from') ?? '',
      to: url.searchParams.get('to') ?? '',
    });
    if (input.from > input.to) {
      throw new AppError('VALIDATION_ERROR', 'The range start must be before the range end', 422);
    }
    const ctx = await getDefaultContext();
    const entries = await listDailyRange(ctx, input.from, input.to);
    return ok({ entries });
  });
}

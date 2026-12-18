import { handleApi, ok } from '../../../lib/api';
import { listDueReminders } from '../../../lib/services/reminders';
import { getDefaultContext } from '../../../lib/services/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const reminders = await listDueReminders(ctx);
    return ok({ reminders });
  });
}

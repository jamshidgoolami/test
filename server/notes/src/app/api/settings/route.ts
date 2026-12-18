import { handleApi, ok, readJson } from '../../../lib/api';
import { getDefaultContext, getWorkspaceSnapshot, updateSettings } from '../../../lib/services/workspace';
import { parseOrThrow, updateSettingsSchema } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const snapshot = await getWorkspaceSnapshot(ctx);
    return ok(snapshot.settings);
  });
}

export async function PUT(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updateSettingsSchema, await readJson(request));
    const settings = await updateSettings(ctx, input);
    return ok(settings);
  });
}

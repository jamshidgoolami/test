import { handleApi, ok, readJson } from '../../../lib/api';
import { createCanvas, listCanvases } from '../../../lib/services/canvases';
import { getDefaultContext } from '../../../lib/services/workspace';
import { createCanvasSchema, parseOrThrow } from '../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const canvases = await listCanvases(ctx);
    return ok({ canvases });
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const ctx = await getDefaultContext();
    const input = parseOrThrow(createCanvasSchema, await readJson(request));
    const canvas = await createCanvas(ctx, input);
    return ok({ canvas }, 201);
  });
}

import { handleApi, ok, readJson } from '../../../../lib/api';
import { deleteCanvas, getCanvas, updateCanvas } from '../../../../lib/services/canvases';
import { getDefaultContext } from '../../../../lib/services/workspace';
import { parseOrThrow, updateCanvasSchema, uuidSchema } from '../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const canvasId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const canvas = await getCanvas(ctx, canvasId);
    return ok({ canvas });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const canvasId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(updateCanvasSchema, await readJson(request));
    const canvas = await updateCanvas(ctx, canvasId, input);
    return ok({ canvas });
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const canvasId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    await deleteCanvas(ctx, canvasId);
    return ok({ ok: true });
  });
}

import { handleApi, ok, readJson } from '../../../../../lib/api';
import {
  assignProperty,
  removePropertyFromNote,
  setPropertyValue,
} from '../../../../../lib/services/properties';
import { getDefaultContext } from '../../../../../lib/services/workspace';
import { assignPropertySchema, parseOrThrow, setPropertyValueSchema, uuidSchema } from '../../../../../lib/validation/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const ctx = await getDefaultContext();
    const input = parseOrThrow(assignPropertySchema, await readJson(request));
    const property = await assignProperty(ctx, noteId, input.definitionId);
    return ok({ property }, 201);
  });
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const url = new URL(request.url);
    const definitionId = parseOrThrow(uuidSchema, url.searchParams.get('definitionId') ?? '');
    const ctx = await getDefaultContext();
    const input = parseOrThrow(setPropertyValueSchema, await readJson(request));
    const property = await setPropertyValue(ctx, noteId, definitionId, input.value);
    return ok({ property });
  });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleApi(async () => {
    const { id } = await context.params;
    const noteId = parseOrThrow(uuidSchema, id);
    const url = new URL(request.url);
    const definitionId = parseOrThrow(uuidSchema, url.searchParams.get('definitionId') ?? '');
    const ctx = await getDefaultContext();
    await removePropertyFromNote(ctx, noteId, definitionId);
    return ok({ ok: true });
  });
}

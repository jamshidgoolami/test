import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { canvasAssets, canvases, type CanvasRow } from '../db/schema';
import { AppError } from '../errors';
import { getStorage, storageKeyFor } from '../storage';
import { iso, sanitizeFileName } from './shared';
import type {
  CanvasAssetDTO,
  CanvasDTO,
  CanvasDataDTO,
  RoleContext,
} from '../types';

export const MAX_CANVAS_ASSET_BYTES =
  Math.max(1, Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB || 10)) * 1024 * 1024;
const ALLOWED_CANVAS_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

const EMPTY_DATA: CanvasDataDTO = { cards: [], edges: [], groups: [], viewport: { x: 0, y: 0, zoom: 1 } };

function normalizeData(raw: unknown): CanvasDataDTO {
  const input = (raw ?? {}) as Partial<CanvasDataDTO>;
  const viewport = input.viewport ?? EMPTY_DATA.viewport;
  return {
    cards: Array.isArray(input.cards) ? input.cards : [],
    edges: Array.isArray(input.edges) ? input.edges : [],
    groups: Array.isArray(input.groups)
      ? input.groups.map((group) => ({
          id: String(group.id),
          title: String(group.title ?? '').slice(0, 120),
          x: Number.isFinite(group.x) ? group.x : 0,
          y: Number.isFinite(group.y) ? group.y : 0,
          width: Number.isFinite(group.width) ? Math.max(160, group.width) : 480,
          height: Number.isFinite(group.height) ? Math.max(120, group.height) : 320,
          ...(typeof group.color === 'string' ? { color: group.color.slice(0, 40) } : {}),
        }))
      : [],
    viewport: {
      x: Number.isFinite(viewport.x) ? viewport.x : 0,
      y: Number.isFinite(viewport.y) ? viewport.y : 0,
      zoom: Number.isFinite(viewport.zoom) ? Math.min(3, Math.max(0.2, viewport.zoom)) : 1,
    },
  };
}

function canvasDto(row: CanvasRow): CanvasDTO {
  return {
    id: row.id,
    title: row.title,
    data: normalizeData(row.data),
    version: row.version,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function listCanvases(ctx: RoleContext): Promise<CanvasDTO[]> {
  const rows = await db
    .select()
    .from(canvases)
    .where(eq(canvases.workspaceId, ctx.workspaceId))
    .orderBy(desc(canvases.updatedAt));
  return rows.map(canvasDto);
}

async function requireCanvas(ctx: RoleContext, canvasId: string): Promise<CanvasRow> {
  const [row] = await db
    .select()
    .from(canvases)
    .where(and(eq(canvases.id, canvasId), eq(canvases.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!row) throw new AppError('CANVAS_NOT_FOUND', 'Canvas not found', 404);
  return row;
}

export async function getCanvas(ctx: RoleContext, canvasId: string): Promise<CanvasDTO> {
  return canvasDto(await requireCanvas(ctx, canvasId));
}

export async function createCanvas(
  ctx: RoleContext,
  input: { title: string; data?: Partial<CanvasDataDTO> },
): Promise<CanvasDTO> {
  const title = input.title.trim().slice(0, 120);
  if (!title) throw new AppError('VALIDATION_ERROR', 'Canvas title is required', 422);
  const data = normalizeData({ ...EMPTY_DATA, ...(input.data ?? {}) });
  const [row] = await db
    .insert(canvases)
    .values({
      workspaceId: ctx.workspaceId,
      title,
      data: data as unknown as Record<string, unknown>,
      createdById: ctx.userId,
    })
    .returning();
  return canvasDto(row);
}

export async function updateCanvas(
  ctx: RoleContext,
  canvasId: string,
  input: { title?: string; data?: Partial<CanvasDataDTO>; baseVersion?: number },
): Promise<CanvasDTO> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(canvases)
      .where(and(eq(canvases.id, canvasId), eq(canvases.workspaceId, ctx.workspaceId)))
      .for('update');
    if (!existing) throw new AppError('CANVAS_NOT_FOUND', 'Canvas not found', 404);
    if (input.baseVersion !== undefined && input.baseVersion !== existing.version) {
      throw new AppError('VERSION_CONFLICT', 'This canvas was changed in another tab or session', 409, {
        canvas: canvasDto(existing),
      });
    }
    const [row] = await tx
      .update(canvases)
      .set({
        ...(input.title !== undefined ? { title: input.title.trim().slice(0, 120) } : {}),
        ...(input.data !== undefined
          ? { data: normalizeData(input.data) as unknown as Record<string, unknown> }
          : {}),
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(canvases.id, canvasId))
      .returning();
    return canvasDto(row);
  });
}

function assetIdsInCanvas(data: unknown): string[] {
  const text = JSON.stringify(data ?? {});
  const ids = new Set<string>();
  const pattern = /\/api\/canvas-assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) ids.add(match[1]);
  return [...ids];
}

export async function deleteCanvas(ctx: RoleContext, canvasId: string): Promise<void> {
  const removed = await db.transaction(async (tx) => {
    const [canvas] = await tx
      .select()
      .from(canvases)
      .where(and(eq(canvases.id, canvasId), eq(canvases.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!canvas) throw new AppError('CANVAS_NOT_FOUND', 'Canvas not found', 404);
    await tx.delete(canvases).where(eq(canvases.id, canvasId));

    // Delete image assets that only this canvas referenced.
    const candidates = assetIdsInCanvas(canvas.data);
    const removedKeys: string[] = [];
    if (candidates.length > 0) {
      const remaining = await tx
        .select({ data: canvases.data })
        .from(canvases)
        .where(eq(canvases.workspaceId, ctx.workspaceId));
      const stillUsed = new Set<string>();
      for (const row of remaining) for (const id of assetIdsInCanvas(row.data)) stillUsed.add(id);
      const orphanIds = candidates.filter((id) => !stillUsed.has(id));
      if (orphanIds.length > 0) {
        const deletedAssets = await tx
          .delete(canvasAssets)
          .where(and(eq(canvasAssets.workspaceId, ctx.workspaceId), inArray(canvasAssets.id, orphanIds)))
          .returning({ storageKey: canvasAssets.storageKey });
        removedKeys.push(...deletedAssets.map((row) => row.storageKey));
      }
    }
    return removedKeys;
  });
  if (removed.length > 0) {
    const storage = getStorage();
    await Promise.allSettled(removed.map((key) => storage.delete(key)));
  }
}

/** Deletes an unused canvas image. Assets referenced by any canvas are rejected. */
export async function deleteCanvasAsset(ctx: RoleContext, assetId: string): Promise<void> {
  const key = await db.transaction(async (tx) => {
    const [asset] = await tx
      .select()
      .from(canvasAssets)
      .where(and(eq(canvasAssets.id, assetId), eq(canvasAssets.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!asset) throw new AppError('ATTACHMENT_NOT_FOUND', 'Image not found', 404);
    const rows = await tx
      .select({ data: canvases.data })
      .from(canvases)
      .where(eq(canvases.workspaceId, ctx.workspaceId));
    if (rows.some((row) => assetIdsInCanvas(row.data).includes(assetId))) {
      throw new AppError('ASSET_IN_USE', 'This image is used by a canvas', 409);
    }
    await tx.delete(canvasAssets).where(eq(canvasAssets.id, assetId));
    return asset.storageKey;
  });
  await getStorage().delete(key).catch(() => undefined);
}

/* -------------------------------------------------------------------------- */
/*                               Canvas images                                */
/* -------------------------------------------------------------------------- */

function assetDto(row: typeof canvasAssets.$inferSelect): CanvasAssetDTO {
  return {
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    url: `/api/canvas-assets/${row.id}`,
  };
}

export async function createCanvasAsset(
  ctx: RoleContext,
  input: { fileName: string; mimeType: string; data: Buffer },
): Promise<CanvasAssetDTO> {
  if (!input.data || input.data.length === 0) throw new AppError('FILE_EMPTY', 'File is empty', 422);
  if (input.data.length > MAX_CANVAS_ASSET_BYTES) {
    throw new AppError('FILE_TOO_LARGE', 'Image is larger than the 10 MB limit', 413);
  }
  const mimeType = (input.mimeType || '').toLowerCase().slice(0, 120);
  if (!ALLOWED_CANVAS_IMAGE_TYPES.has(mimeType)) {
    throw new AppError('FILE_TYPE_NOT_ALLOWED', 'Only PNG, JPEG, GIF, WebP and AVIF images are allowed', 415);
  }
  const fileName = sanitizeFileName(input.fileName);
  const storage = getStorage();
  const key = storageKeyFor(ctx.workspaceId, 'canvas', fileName);
  await storage.put(key, input.data, mimeType);
  try {
    const [row] = await db
      .insert(canvasAssets)
      .values({
        workspaceId: ctx.workspaceId,
        fileName,
        storageKey: key,
        mimeType,
        sizeBytes: input.data.length,
      })
      .returning();
    return assetDto(row);
  } catch (error) {
    await storage.delete(key).catch(() => undefined);
    throw error;
  }
}

export async function getCanvasAssetWithContent(
  ctx: RoleContext,
  assetId: string,
): Promise<{ row: typeof canvasAssets.$inferSelect; data: Buffer }> {
  const [row] = await db
    .select()
    .from(canvasAssets)
    .where(and(eq(canvasAssets.id, assetId), eq(canvasAssets.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!row) throw new AppError('ATTACHMENT_NOT_FOUND', 'Image not found', 404);
  const data = await getStorage().get(row.storageKey);
  return { row, data };
}

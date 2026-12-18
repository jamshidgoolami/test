import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db';
import { noteTemplates, type NoteTemplateRow } from '../db/schema';
import { AppError } from '../errors';
import { normalizeNoteContent, sanitizeTiptapDoc } from '../markdown/server';
import { iso } from './shared';
import type { NoteTemplateDTO, RoleContext, TiptapDoc } from '../types';

function templateDto(row: NoteTemplateRow): NoteTemplateDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    contentJson: sanitizeTiptapDoc(row.contentJson) as TiptapDoc,
    contentHtml: row.contentHtml,
    contentMarkdown: row.contentMarkdown,
    isDailyDefault: row.isDailyDefault,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function listTemplates(ctx: RoleContext): Promise<NoteTemplateDTO[]> {
  const rows = await db
    .select()
    .from(noteTemplates)
    .where(eq(noteTemplates.workspaceId, ctx.workspaceId))
    .orderBy(desc(noteTemplates.isDailyDefault), desc(noteTemplates.updatedAt));
  return rows.map(templateDto);
}

export async function getDailyTemplate(ctx: RoleContext): Promise<NoteTemplateRow | null> {
  const [row] = await db
    .select()
    .from(noteTemplates)
    .where(and(eq(noteTemplates.workspaceId, ctx.workspaceId), eq(noteTemplates.isDailyDefault, true)))
    .limit(1);
  return row ?? null;
}

async function assertNameAvailable(ctx: RoleContext, name: string, exceptId?: string) {
  const [existing] = await db
    .select({ id: noteTemplates.id })
    .from(noteTemplates)
    .where(and(eq(noteTemplates.workspaceId, ctx.workspaceId), eq(noteTemplates.name, name)))
    .limit(1);
  if (existing && existing.id !== exceptId) {
    throw new AppError('TEMPLATE_EXISTS', 'A template with this name already exists', 409);
  }
}

export async function createTemplate(
  ctx: RoleContext,
  input: {
    name: string;
    description?: string;
    contentJson: Record<string, unknown>;
    contentHtml: string;
    isDailyDefault?: boolean;
  },
): Promise<NoteTemplateDTO> {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new AppError('VALIDATION_ERROR', 'Template name is required', 422);
  await assertNameAvailable(ctx, name);
  const normalized = normalizeNoteContent(input.contentHtml ?? '');
  const contentJson = sanitizeTiptapDoc(input.contentJson);
  return db.transaction(async (tx) => {
    if (input.isDailyDefault) {
      await tx
        .update(noteTemplates)
        .set({ isDailyDefault: false, updatedAt: new Date() })
        .where(and(eq(noteTemplates.workspaceId, ctx.workspaceId), eq(noteTemplates.isDailyDefault, true)));
    }
    const [row] = await tx
      .insert(noteTemplates)
      .values({
        workspaceId: ctx.workspaceId,
        name,
        description: (input.description ?? '').trim().slice(0, 500),
        contentJson,
        contentHtml: normalized.contentHtml,
        contentMarkdown: normalized.contentMarkdown,
        isDailyDefault: Boolean(input.isDailyDefault),
        createdById: ctx.userId,
      })
      .returning();
    return templateDto(row);
  });
}

export async function updateTemplate(
  ctx: RoleContext,
  templateId: string,
  input: {
    name?: string;
    description?: string;
    contentJson?: Record<string, unknown>;
    contentHtml?: string;
    isDailyDefault?: boolean;
  },
): Promise<NoteTemplateDTO> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(noteTemplates)
      .where(and(eq(noteTemplates.id, templateId), eq(noteTemplates.workspaceId, ctx.workspaceId)))
      .for('update');
    if (!existing) throw new AppError('TEMPLATE_NOT_FOUND', 'Template not found', 404);

    let name: string | undefined;
    if (input.name !== undefined) {
      name = input.name.trim().slice(0, 120);
      if (!name) throw new AppError('VALIDATION_ERROR', 'Template name is required', 422);
      if (name !== existing.name) {
        const [conflict] = await tx
          .select({ id: noteTemplates.id })
          .from(noteTemplates)
          .where(and(eq(noteTemplates.workspaceId, ctx.workspaceId), eq(noteTemplates.name, name)))
          .limit(1);
        if (conflict && conflict.id !== templateId) {
          throw new AppError('TEMPLATE_EXISTS', 'A template with this name already exists', 409);
        }
      }
    }

    let contentPatch: Partial<typeof noteTemplates.$inferInsert> = {};
    if (input.contentHtml !== undefined || input.contentJson !== undefined) {
      const html = input.contentHtml ?? existing.contentHtml;
      const json = input.contentJson ?? existing.contentJson;
      const normalized = normalizeNoteContent(html);
      contentPatch = {
        contentJson: sanitizeTiptapDoc(json),
        contentHtml: normalized.contentHtml,
        contentMarkdown: normalized.contentMarkdown,
      };
    }

    if (input.isDailyDefault) {
      await tx
        .update(noteTemplates)
        .set({ isDailyDefault: false, updatedAt: new Date() })
        .where(and(eq(noteTemplates.workspaceId, ctx.workspaceId), eq(noteTemplates.isDailyDefault, true)));
    }

    const [row] = await tx
      .update(noteTemplates)
      .set({
        ...(name !== undefined ? { name } : {}),
        ...(input.description !== undefined ? { description: input.description.trim().slice(0, 500) } : {}),
        ...contentPatch,
        ...(input.isDailyDefault !== undefined ? { isDailyDefault: input.isDailyDefault } : {}),
        updatedAt: new Date(),
      })
      .where(eq(noteTemplates.id, templateId))
      .returning();
    return templateDto(row);
  });
}

export async function deleteTemplate(ctx: RoleContext, templateId: string): Promise<void> {
  const deleted = await db
    .delete(noteTemplates)
    .where(and(eq(noteTemplates.id, templateId), eq(noteTemplates.workspaceId, ctx.workspaceId)))
    .returning({ id: noteTemplates.id });
  if (deleted.length === 0) throw new AppError('TEMPLATE_NOT_FOUND', 'Template not found', 404);
}

import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { noteProperties, propertyDefinitions, type PropertyDefinitionRow } from '../db/schema';
import { AppError } from '../errors';
import { iso, requireActiveNote } from './shared';
import { dateStringSchema } from '../validation/schemas';
import type {
  NotePropertyDTO,
  PropertyDefinitionDTO,
  PropertyTypeDTO,
  RoleContext,
} from '../types';

function definitionDto(row: PropertyDefinitionRow): PropertyDefinitionDTO {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    options: Array.isArray(row.options) ? row.options : [],
    createdAt: iso(row.createdAt),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean((error as { code?: string })?.code === '23505');
}

function normalizeOptions(options: string[] | undefined): string[] {
  const unique: string[] = [];
  for (const raw of options ?? []) {
    const value = raw.trim();
    if (value && !unique.some((item) => item.toLowerCase() === value.toLowerCase())) unique.push(value);
  }
  return unique;
}

export async function listPropertyDefinitions(ctx: RoleContext): Promise<PropertyDefinitionDTO[]> {
  const rows = await db
    .select()
    .from(propertyDefinitions)
    .where(eq(propertyDefinitions.workspaceId, ctx.workspaceId))
    .orderBy(propertyDefinitions.createdAt);
  return rows.map(definitionDto);
}

async function assertNameAvailable(ctx: RoleContext, name: string, excludeId?: string) {
  const rows = await db
    .select({ id: propertyDefinitions.id })
    .from(propertyDefinitions)
    .where(
      and(
        eq(propertyDefinitions.workspaceId, ctx.workspaceId),
        sql`lower(${propertyDefinitions.name}) = lower(${name})`,
      ),
    );
  if (rows.some((row) => row.id !== excludeId)) {
    throw new AppError('PROPERTY_EXISTS', 'A property with this name already exists', 409);
  }
}

export async function createPropertyDefinition(
  ctx: RoleContext,
  input: { name: string; type: PropertyTypeDTO; options?: string[] },
): Promise<PropertyDefinitionDTO> {
  const name = input.name.trim();
  if (!name) throw new AppError('VALIDATION_ERROR', 'Property name is required', 422);
  const needsOptions = input.type === 'select' || input.type === 'multiselect';
  const options = needsOptions ? normalizeOptions(input.options) : [];
  if (needsOptions && options.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Options are required for this property type', 422);
  }
  await assertNameAvailable(ctx, name);
  try {
    const [row] = await db
      .insert(propertyDefinitions)
      .values({ workspaceId: ctx.workspaceId, name, type: input.type, options })
      .returning();
    return definitionDto(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError('PROPERTY_EXISTS', 'A property with this name already exists', 409);
    }
    throw error;
  }
}

export async function updatePropertyDefinition(
  ctx: RoleContext,
  definitionId: string,
  input: { name?: string; options?: string[] },
): Promise<PropertyDefinitionDTO> {
  const [existing] = await db
    .select()
    .from(propertyDefinitions)
    .where(
      and(eq(propertyDefinitions.id, definitionId), eq(propertyDefinitions.workspaceId, ctx.workspaceId)),
    )
    .limit(1);
  if (!existing) throw new AppError('PROPERTY_NOT_FOUND', 'Property not found', 404);

  let nextOptions = existing.options;
  if (input.options !== undefined) {
    if (existing.type === 'select' || existing.type === 'multiselect') {
      nextOptions = normalizeOptions(input.options);
      if (nextOptions.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'Options are required for this property type', 422);
      }
    } else {
      nextOptions = [];
    }
  }
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new AppError('VALIDATION_ERROR', 'Property name is required', 422);
    await assertNameAvailable(ctx, name, definitionId);
  }

  try {
    const [row] = await db
      .update(propertyDefinitions)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        options: nextOptions,
        updatedAt: new Date(),
      })
      .where(eq(propertyDefinitions.id, definitionId))
      .returning();
    return definitionDto(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError('PROPERTY_EXISTS', 'A property with this name already exists', 409);
    }
    throw error;
  }
}

export async function deletePropertyDefinition(ctx: RoleContext, definitionId: string): Promise<void> {
  const deleted = await db
    .delete(propertyDefinitions)
    .where(
      and(eq(propertyDefinitions.id, definitionId), eq(propertyDefinitions.workspaceId, ctx.workspaceId)),
    )
    .returning({ id: propertyDefinitions.id });
  if (deleted.length === 0) throw new AppError('PROPERTY_NOT_FOUND', 'Property not found', 404);
}

export function validatePropertyValue(type: PropertyTypeDTO, options: string[], value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (type) {
    case 'text': {
      if (typeof value !== 'string') {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must be text', 422);
      }
      if (value.length > 5000) throw new AppError('PROPERTY_VALUE_INVALID', 'Text is too long', 422);
      return value;
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must be a number', 422);
      }
      return value;
    }
    case 'date': {
      if (typeof value !== 'string') {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must be a date', 422);
      }
      const parsed = dateStringSchema.safeParse(value);
      if (!parsed.success) throw new AppError('PROPERTY_VALUE_INVALID', 'Date is not valid', 422);
      return parsed.data;
    }
    case 'checkbox': {
      if (typeof value !== 'boolean') {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must be true or false', 422);
      }
      return value;
    }
    case 'select': {
      if (typeof value !== 'string' || !options.includes(value)) {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must be one of the options', 422);
      }
      return value;
    }
    case 'multiselect': {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !options.includes(item))) {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must contain valid options', 422);
      }
      return [...new Set(value as string[])];
    }
    case 'url': {
      if (typeof value !== 'string' || value.length > 2048) {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must be a URL', 422);
      }
      try {
        const url = new URL(value);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
      } catch {
        throw new AppError('PROPERTY_VALUE_INVALID', 'Value must be a valid http(s) URL', 422);
      }
      return value;
    }
    default:
      throw new AppError('PROPERTY_VALUE_INVALID', 'Unsupported property type', 422);
  }
}

export async function assignProperty(
  ctx: RoleContext,
  noteId: string,
  definitionId: string,
): Promise<NotePropertyDTO> {
  return db.transaction(async (tx) => {
    await requireActiveNote(tx, ctx.workspaceId, noteId);
    const [definition] = await tx
      .select()
      .from(propertyDefinitions)
      .where(
        and(
          eq(propertyDefinitions.id, definitionId),
          eq(propertyDefinitions.workspaceId, ctx.workspaceId),
        ),
      )
      .limit(1);
    if (!definition) throw new AppError('PROPERTY_NOT_FOUND', 'Property not found', 404);

    const inserted = await tx
      .insert(noteProperties)
      .values({ noteId, definitionId, value: null })
      .onConflictDoNothing({ target: [noteProperties.noteId, noteProperties.definitionId] })
      .returning();
    let row = inserted[0];
    if (!row) {
      const [existing] = await tx
        .select()
        .from(noteProperties)
        .where(and(eq(noteProperties.noteId, noteId), eq(noteProperties.definitionId, definitionId)))
        .limit(1);
      row = existing;
    }
    return {
      id: row.id,
      definitionId: definition.id,
      name: definition.name,
      type: definition.type,
      options: definition.options,
      value: row.value ?? null,
    };
  });
}

export async function setPropertyValue(
  ctx: RoleContext,
  noteId: string,
  definitionId: string,
  rawValue: unknown,
): Promise<NotePropertyDTO> {
  return db.transaction(async (tx) => {
    await requireActiveNote(tx, ctx.workspaceId, noteId);
    const [existing] = await tx
      .select({ property: noteProperties, definition: propertyDefinitions })
      .from(noteProperties)
      .innerJoin(propertyDefinitions, eq(propertyDefinitions.id, noteProperties.definitionId))
      .where(
        and(
          eq(noteProperties.noteId, noteId),
          eq(noteProperties.definitionId, definitionId),
          eq(propertyDefinitions.workspaceId, ctx.workspaceId),
        ),
      )
      .limit(1);
    if (!existing) throw new AppError('PROPERTY_NOT_ASSIGNED', 'Property is not assigned to this note', 404);
    const value = validatePropertyValue(existing.definition.type, existing.definition.options, rawValue);
    const [updated] = await tx
      .update(noteProperties)
      .set({ value, updatedAt: new Date() })
      .where(eq(noteProperties.id, existing.property.id))
      .returning();
    return {
      id: updated.id,
      definitionId: existing.definition.id,
      name: existing.definition.name,
      type: existing.definition.type,
      options: existing.definition.options,
      value: updated.value ?? null,
    };
  });
}

export async function removePropertyFromNote(
  ctx: RoleContext,
  noteId: string,
  definitionId: string,
): Promise<void> {
  await requireActiveNote(db, ctx.workspaceId, noteId);
  await db
    .delete(noteProperties)
    .where(and(eq(noteProperties.noteId, noteId), eq(noteProperties.definitionId, definitionId)));
}


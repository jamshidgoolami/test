import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db';
import {
  attachments,
  bases,
  dailyNotes,
  folders,
  noteProperties,
  notes,
  noteTags,
  propertyDefinitions,
  tags,
  type BaseRow,
} from '../db/schema';
import { AppError } from '../errors';
import { iso, requireActiveNote, tagDto } from './shared';
import type {
  BaseConfigDTO,
  BaseDTO,
  BaseFilter,
  BaseRowDTO,
  PropertyDefinitionDTO,
  RoleContext,
} from '../types';
import { getSubtreeFolderIds } from './shared';

export const DEFAULT_BASE_CONFIG: BaseConfigDTO = {
  folderIds: null,
  includeSubfolders: true,
  view: 'table',
  columns: ['title', 'folder', 'tags', 'updatedAt'],
  columnWidths: {},
  filters: [],
  filterMode: 'and',
  sorts: [{ key: 'updatedAt', direction: 'desc' }],
  calendarDateKey: 'updatedAt',
  groupBy: 'none',
  summaries: {},
  savedViews: [],
  activeViewId: null,
};

const BASE_VIEWS = ['table', 'cards', 'list', 'calendar', 'gallery', 'board'] as const;
const SUMMARY_KINDS = new Set(['count', 'sum', 'avg', 'min', 'max', 'filled']);

type BaseViewPortion = Omit<BaseConfigDTO, 'savedViews' | 'activeViewId'>;

function normalizePortion(raw: unknown): BaseViewPortion {
  const input = (raw ?? {}) as Partial<BaseConfigDTO>;
  const summaries: BaseConfigDTO['summaries'] = {};
  if (input.summaries && typeof input.summaries === 'object') {
    for (const [key, value] of Object.entries(input.summaries)) {
      if (typeof value === 'string' && SUMMARY_KINDS.has(value)) {
        summaries[key] = value as BaseConfigDTO['summaries'][string];
      }
    }
  }
  return {
    folderIds: Array.isArray(input.folderIds) ? input.folderIds.map(String) : null,
    includeSubfolders: input.includeSubfolders !== false,
    view: BASE_VIEWS.includes(input.view as (typeof BASE_VIEWS)[number])
      ? (input.view as BaseViewPortion['view'])
      : 'table',
    columns: Array.isArray(input.columns) ? input.columns.map(String) : [...DEFAULT_BASE_CONFIG.columns],
    columnWidths:
      input.columnWidths && typeof input.columnWidths === 'object' ? { ...input.columnWidths } : {},
    filters: Array.isArray(input.filters) ? (input.filters as BaseFilter[]) : [],
    filterMode: input.filterMode === 'or' ? 'or' : 'and',
    sorts: Array.isArray(input.sorts) ? input.sorts : [],
    calendarDateKey: typeof input.calendarDateKey === 'string' ? input.calendarDateKey : 'updatedAt',
    groupBy: typeof input.groupBy === 'string' && input.groupBy ? input.groupBy : 'none',
    summaries,
  };
}

function normalizeConfig(raw: unknown): BaseConfigDTO {
  const input = (raw ?? {}) as Partial<BaseConfigDTO>;
  const portion = normalizePortion(input);
  const savedViews = Array.isArray(input.savedViews)
    ? input.savedViews
        .filter((item) => item && typeof item === 'object')
        .slice(0, 20)
        .map((item) => ({
          id: String(item.id ?? crypto.randomUUID()).slice(0, 80),
          name: String(item.name ?? '').trim().slice(0, 80) || 'View',
          config: normalizePortion(item.config),
        }))
    : [];
  return {
    ...portion,
    savedViews,
    activeViewId: typeof input.activeViewId === 'string' && input.activeViewId ? input.activeViewId : null,
  };
}

function baseDto(row: BaseRow): BaseDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    config: normalizeConfig(row.config),
    version: row.version,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function listBases(ctx: RoleContext): Promise<BaseDTO[]> {
  const rows = await db
    .select()
    .from(bases)
    .where(eq(bases.workspaceId, ctx.workspaceId))
    .orderBy(desc(bases.updatedAt));
  return rows.map(baseDto);
}

async function requireBase(ctx: RoleContext, baseId: string): Promise<BaseRow> {
  const [row] = await db
    .select()
    .from(bases)
    .where(and(eq(bases.id, baseId), eq(bases.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!row) throw new AppError('BASE_NOT_FOUND', 'Base not found', 404);
  return row;
}

export async function getBase(ctx: RoleContext, baseId: string): Promise<BaseDTO> {
  return baseDto(await requireBase(ctx, baseId));
}

export async function createBase(
  ctx: RoleContext,
  input: { name: string; description?: string; config?: Partial<BaseConfigDTO> },
): Promise<BaseDTO> {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new AppError('VALIDATION_ERROR', 'Base name is required', 422);
  const config = normalizeConfig({ ...DEFAULT_BASE_CONFIG, ...(input.config ?? {}) });
  const [row] = await db
    .insert(bases)
    .values({
      workspaceId: ctx.workspaceId,
      name,
      description: (input.description ?? '').slice(0, 1000),
      config: config as unknown as Record<string, unknown>,
      createdById: ctx.userId,
    })
    .returning();
  return baseDto(row);
}

export async function updateBase(
  ctx: RoleContext,
  baseId: string,
  input: { name?: string; description?: string; config?: Partial<BaseConfigDTO>; baseVersion?: number },
): Promise<BaseDTO> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(bases)
      .where(and(eq(bases.id, baseId), eq(bases.workspaceId, ctx.workspaceId)))
      .for('update');
    if (!existing) throw new AppError('BASE_NOT_FOUND', 'Base not found', 404);
    if (input.baseVersion !== undefined && input.baseVersion !== existing.version) {
      throw new AppError('VERSION_CONFLICT', 'This base was changed in another tab or session', 409, {
        base: baseDto(existing),
      });
    }
    const nextConfig = input.config
      ? normalizeConfig({ ...normalizeConfig(existing.config), ...input.config })
      : normalizeConfig(existing.config);
    const [row] = await tx
      .update(bases)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim().slice(0, 120) } : {}),
        ...(input.description !== undefined ? { description: input.description.slice(0, 1000) } : {}),
        ...(input.config !== undefined ? { config: nextConfig as unknown as Record<string, unknown> } : {}),
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(bases.id, baseId))
      .returning();
    return baseDto(row);
  });
}

export async function deleteBase(ctx: RoleContext, baseId: string): Promise<void> {
  const deleted = await db
    .delete(bases)
    .where(and(eq(bases.id, baseId), eq(bases.workspaceId, ctx.workspaceId)))
    .returning({ id: bases.id });
  if (deleted.length === 0) throw new AppError('BASE_NOT_FOUND', 'Base not found', 404);
}

/* -------------------------------------------------------------------------- */
/*                            Querying rows for a view                        */
/* -------------------------------------------------------------------------- */

interface RawRow {
  id: string;
  title: string;
  icon: string | null;
  folderId: string;
  pinned: boolean;
  favorite: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  dailyDate: string | null;
  tags: BaseRowDTO['tags'];
  properties: Record<string, unknown>;
  folderPath: string[];
  coverUrl: string | null;
}

function folderPathFor(
  folderMap: Map<string, { id: string; name: string; parentId: string | null }>,
  folderId: string,
): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  let current = folderMap.get(folderId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    current = current.parentId ? folderMap.get(current.parentId) : undefined;
  }
  return names;
}

function propertySearchText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(propertySearchText).join(' ');
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function compareValues(a: unknown, b: unknown, direction: 'asc' | 'desc'): number {
  const emptyA = a === null || a === undefined || a === '';
  const emptyB = b === null || b === undefined || b === '';
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;
  if (emptyB) return -1;
  let result: number;
  if (typeof a === 'number' && typeof b === 'number') result = a - b;
  else if (typeof a === 'boolean' && typeof b === 'boolean') result = Number(a) - Number(b);
  else if (Array.isArray(a) && Array.isArray(b)) result = a.join(',').localeCompare(b.join(','), 'fa');
  else result = String(a).localeCompare(String(b), 'fa', { numeric: true, sensitivity: 'base' });
  return direction === 'desc' ? -result : result;
}

function rowValue(row: RawRow, key: string): unknown {
  if (key.startsWith('prop:')) return row.properties[key.slice(5)] ?? null;
  switch (key) {
    case 'title':
      return row.title;
    case 'folder':
      return row.folderPath.join(' / ');
    case 'tags':
      return row.tags.map((tag) => tag.name).join('، ');
    case 'createdAt':
      return row.createdAt.toISOString();
    case 'updatedAt':
      return row.updatedAt.toISOString();
    case 'dailyDate':
      return row.dailyDate;
    default:
      return null;
  }
}

function matchesFilter(row: RawRow, filter: BaseFilter, definitions: Map<string, PropertyDefinitionDTO>): boolean {
  const raw = rowValue(row, filter.key);
  const target = filter.value ?? '';
  const text = propertySearchText(raw).toLocaleLowerCase('fa');
  const needle = target.toLocaleLowerCase('fa');
  const isEmpty = raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0);

  switch (filter.op) {
    case 'isEmpty':
      return isEmpty;
    case 'isNotEmpty':
      return !isEmpty;
    case 'contains':
      return text.includes(needle);
    case 'notContains':
      return !text.includes(needle);
    case 'equals': {
      if (typeof raw === 'boolean') return String(raw) === needle;
      if (typeof raw === 'number') return String(raw) === needle.trim();
      if (Array.isArray(raw)) return raw.some((item) => String(item).toLocaleLowerCase('fa') === needle);
      return text === needle;
    }
    case 'notEquals':
      return !matchesFilter(row, { ...filter, op: 'equals' }, definitions);
    case 'gt':
    case 'lt': {
      if (isEmpty) return false;
      let left: number | string = raw as number | string;
      let right: number | string = target;
      if (typeof raw === 'number' || (!Number.isNaN(Number(target)) && filter.key.startsWith('prop:'))) {
        const def = filter.key.startsWith('prop:') ? definitions.get(filter.key.slice(5)) : undefined;
        if (typeof raw === 'number' || def?.type === 'number') {
          left = Number(raw);
          right = Number(target);
          if (Number.isNaN(left) || Number.isNaN(right)) return false;
        }
      }
      if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
        left = raw.slice(0, 10);
        right = target.slice(0, 10);
      }
      const cmp = left > right ? 1 : left < right ? -1 : 0;
      return filter.op === 'gt' ? cmp > 0 : cmp < 0;
    }
    case 'before':
      return !isEmpty && String(raw).slice(0, 10) < target.slice(0, 10);
    case 'after':
      return !isEmpty && String(raw).slice(0, 10) > target.slice(0, 10);
    default:
      return true;
  }
}

/**
 * Runs a Base and returns the matching notes with their live property values, tags and
 * folder path. Filters and sorts are evaluated against the authoritative note data so
 * inline edits inside a Base are reflected immediately.
 */
export async function queryBaseRows(
  ctx: RoleContext,
  configInput: Partial<BaseConfigDTO> | undefined,
  options?: { limit?: number },
): Promise<BaseRowDTO[]> {
  const config = normalizeConfig({ ...DEFAULT_BASE_CONFIG, ...(configInput ?? {}) });
  const limit = Math.min(Math.max(options?.limit ?? 5000, 1), 10000);

  // Resolve the folder scope (including descendants).
  let allowedFolderIds: string[] | null = null;
  if (config.folderIds !== null) {
    const allFolders = await db
      .select({ id: folders.id, parentId: folders.parentId, deletedAt: folders.deletedAt })
      .from(folders)
      .where(eq(folders.workspaceId, ctx.workspaceId));
    const set = new Set<string>();
    const collect = (rootId: string) => {
      set.add(rootId);
      if (!config.includeSubfolders) return;
      let frontier = [rootId];
      while (frontier.length > 0) {
        const next: string[] = [];
        for (const folder of allFolders) {
          if (folder.parentId && frontier.includes(folder.parentId) && !set.has(folder.id)) {
            set.add(folder.id);
            next.push(folder.id);
          }
        }
        frontier = next;
      }
    };
    for (const id of config.folderIds) collect(id);
    allowedFolderIds = [...set];
    if (allowedFolderIds.length === 0) return [];
  }

  const conditions = [eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt)];
  if (allowedFolderIds) conditions.push(inArray(notes.folderId, allowedFolderIds));

  // Default/unfiltered Bases sort by updatedAt in the database and apply the limit there,
  // so a large workspace is not read into memory on every open. Filtered views still need
  // the full scoped candidate set because filters can target tags/folders/properties.
  const activeSorts = config.sorts.length > 0 ? config.sorts : DEFAULT_BASE_CONFIG.sorts;
  const sqlSortable = activeSorts.every((sort) => ['title', 'createdAt', 'updatedAt', 'dailyDate'].includes(sort.key));
  const canLimitInSql = config.filters.length === 0 && sqlSortable;
  const sqlOrder = activeSorts.map((sort) => {
    const column =
      sort.key === 'title'
        ? notes.title
        : sort.key === 'createdAt'
          ? notes.createdAt
          : sort.key === 'dailyDate'
            ? dailyNotes.date
            : notes.updatedAt;
    return sort.direction === 'desc' ? desc(column) : asc(column);
  });

  const baseQuery = db
    .select({
      id: notes.id,
      title: notes.title,
      icon: notes.icon,
      folderId: notes.folderId,
      pinned: notes.pinned,
      favorite: notes.favorite,
      version: notes.version,
      createdAt: notes.createdAt,
      updatedAt: notes.updatedAt,
      dailyDate: dailyNotes.date,
    })
    .from(notes)
    .leftJoin(dailyNotes, eq(dailyNotes.noteId, notes.id))
    .where(and(...conditions))
    .orderBy(...sqlOrder);
  const noteRows = canLimitInSql ? await baseQuery.limit(limit) : await baseQuery;

  const noteIds = noteRows.map((row) => row.id);
  if (noteIds.length === 0) return [];

  const [folderRows, defRows, propRows, tagRows, coverRows] = await Promise.all([
    db
      .select({ id: folders.id, name: folders.name, parentId: folders.parentId })
      .from(folders)
      .where(eq(folders.workspaceId, ctx.workspaceId)),
    db
      .select()
      .from(propertyDefinitions)
      .where(eq(propertyDefinitions.workspaceId, ctx.workspaceId))
      .orderBy(asc(propertyDefinitions.createdAt)),
    db
      .select({
        noteId: noteProperties.noteId,
        definitionId: noteProperties.definitionId,
        value: noteProperties.value,
      })
      .from(noteProperties)
      .where(inArray(noteProperties.noteId, noteIds)),
    db
      .select({ noteId: noteTags.noteId, tag: tags })
      .from(noteTags)
      .innerJoin(tags, eq(tags.id, noteTags.tagId))
      .where(inArray(noteTags.noteId, noteIds))
      .orderBy(tags.name),
    db
      .select({ noteId: attachments.noteId, id: attachments.id, createdAt: attachments.createdAt })
      .from(attachments)
      .where(and(inArray(attachments.noteId, noteIds), eq(attachments.kind, 'image')))
      .orderBy(asc(attachments.createdAt)),
  ]);

  const folderMap = new Map(folderRows.map((row) => [row.id, row]));
  const definitions = new Map<string, PropertyDefinitionDTO>(
    defRows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        type: row.type,
        options: row.options ?? [],
        createdAt: iso(row.createdAt),
      },
    ]),
  );
  const propsByNote = new Map<string, Record<string, unknown>>();
  for (const row of propRows) {
    const bag = propsByNote.get(row.noteId) ?? {};
    bag[row.definitionId] = row.value ?? null;
    propsByNote.set(row.noteId, bag);
  }
  const tagsByNote = new Map<string, BaseRowDTO['tags']>();
  for (const row of tagRows) {
    const list = tagsByNote.get(row.noteId) ?? [];
    list.push(tagDto(row.tag));
    tagsByNote.set(row.noteId, list);
  }
  const coverByNote = new Map<string, string>();
  for (const row of coverRows) {
    if (!coverByNote.has(row.noteId)) {
      coverByNote.set(row.noteId, `/api/negar/attachments/${row.id}/content`);
    }
  }
  let rows: RawRow[] = noteRows.map((row) => ({
    id: row.id,
    title: row.title,
    icon: row.icon ?? null,
    folderId: row.folderId,
    pinned: row.pinned,
    favorite: row.favorite,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    dailyDate: row.dailyDate ?? null,
    tags: tagsByNote.get(row.id) ?? [],
    properties: propsByNote.get(row.id) ?? {},
    folderPath: folderPathFor(folderMap, row.folderId),
    coverUrl: coverByNote.get(row.id) ?? null,
  }));

  if (config.filters.length > 0) {
    rows = rows.filter((row) => {
      const outcomes = config.filters.map((filter) => matchesFilter(row, filter, definitions));
      return config.filterMode === 'or' ? outcomes.some(Boolean) : outcomes.every(Boolean);
    });
  }

  const sorts = activeSorts;
  if (config.filters.length > 0 || !sqlSortable) {
    rows.sort((a, b) => {
      for (const sort of sorts) {
        const cmp = compareValues(rowValue(a, sort.key), rowValue(b, sort.key), sort.direction);
        if (cmp !== 0) return cmp;
      }
      return b.updatedAt.getTime() - a.updatedAt.getTime();
    });
  }

  return rows.slice(0, limit).map((row) => ({
    id: row.id,
    title: row.title,
    folderId: row.folderId,
    folderPath: row.folderPath,
    icon: row.icon,
    coverUrl: row.coverUrl,
    tags: row.tags,
    properties: row.properties,
    pinned: row.pinned,
    favorite: row.favorite,
    version: row.version,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    dailyDate: row.dailyDate,
  }));
}

export async function getBaseWithRows(
  ctx: RoleContext,
  baseId: string,
): Promise<{ base: BaseDTO; rows: BaseRowDTO[] }> {
  const base = baseDto(await requireBase(ctx, baseId));
  const rows = await queryBaseRows(ctx, base.config);
  return { base, rows };
}

/** Used by the "add note to base scope" helper. */
export async function resolveFolderSubtree(ctx: RoleContext, folderId: string): Promise<string[]> {
  return getSubtreeFolderIds(db, ctx.workspaceId, folderId);
}

export async function noteExists(ctx: RoleContext, noteId: string): Promise<boolean> {
  try {
    await requireActiveNote(db, ctx.workspaceId, noteId);
    return true;
  } catch {
    return false;
  }
}

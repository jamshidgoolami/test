import { z } from 'zod';
import { propertyTypeEnum } from '@/features/notes/lib/db/schema';

const uuid = z.string().uuid();
const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format')
  .refine((value) => {
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, 'Date is not valid');

export const createFolderSchema = z.object({
  name: z.string().trim().min(1).max(120),
  parentId: uuid.nullable().optional(),
});

export const updateFolderSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((data) => data.name !== undefined || data.pinned !== undefined, {
    message: 'No changes supplied',
  });

export const createNoteSchema = z.object({
  folderId: uuid.nullable().optional(),
  title: z.string().max(300).optional(),
  templateId: uuid.nullable().optional(),
});

export const saveNoteSchema = z.object({
  title: z.string().max(300),
  contentJson: z
    .object({ type: z.literal('doc') })
    .passthrough(),
  contentHtml: z.string().max(4_000_000),
  baseVersion: z.number().int().positive(),
  force: z.boolean().optional(),
  saveType: z.enum(['manual', 'autosave']).default('autosave'),
});

export const noteMetaSchema = z
  .object({
    pinned: z.boolean().optional(),
    favorite: z.boolean().optional(),
    icon: z.string().max(64).nullable().optional(),
    coverUrl: z
      .string()
      .max(2048)
      .nullable()
      .optional()
      .refine(
        (value) =>
          value === null ||
          value === undefined ||
          value === '' ||
          /^(https?:\/\/|\/api\/(?:negar\/)?attachments\/[0-9a-f-]{36}\/content(?:[?#].*)?$)/i.test(value),
        'Invalid cover URL',
      ),
    remindAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .refine(
    (data) =>
      data.pinned !== undefined ||
      data.favorite !== undefined ||
      data.icon !== undefined ||
      data.coverUrl !== undefined ||
      data.remindAt !== undefined,
    { message: 'No changes supplied' },
  );

export const moveSchema = z.discriminatedUnion('mode', [
  z.object({
    itemType: z.enum(['folder', 'note']),
    itemId: uuid,
    mode: z.literal('inside'),
    targetId: uuid,
  }),
  z.object({
    itemType: z.enum(['folder', 'note']),
    itemId: uuid,
    mode: z.enum(['before', 'after']),
    targetType: z.enum(['folder', 'note']),
    targetId: uuid,
  }),
  z.object({
    itemType: z.literal('folder'),
    itemId: uuid,
    mode: z.literal('root'),
  }),
]);

export const createTagSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

export const updateTagSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

export const setNoteTagsSchema = z.object({
  tagIds: z.array(uuid).max(50),
});

export const createPropertyDefinitionSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    type: z.enum(propertyTypeEnum.enumValues),
    options: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'select' || data.type === 'multiselect') {
      const unique = new Set((data.options ?? []).map((option) => option.toLowerCase()));
      if (!data.options || data.options.length === 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Options are required' });
      } else if (unique.size !== data.options.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Options must be unique' });
      }
    }
  });

export const updatePropertyDefinitionSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    options: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  })
  .refine((data) => data.name !== undefined || data.options !== undefined, {
    message: 'No changes supplied',
  });

export const assignPropertySchema = z.object({
  definitionId: uuid,
});

export const setPropertyValueSchema = z.object({
  value: z.unknown(),
});

export const updateSettingsSchema = z
  .object({
    locale: z.enum(['fa', 'en']).optional(),
    calendar: z.enum(['jalali', 'gregorian']).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    accentColor: z.enum(['teal', 'indigo', 'rose', 'amber', 'emerald']).optional(),
    density: z.enum(['comfortable', 'compact']).optional(),
    fontFamily: z.enum(['vazirmatn', 'inter', 'system']).optional(),
    fontSize: z.number().int().min(12).max(24).optional(),
    contentWidth: z.number().int().min(560).max(1200).optional(),
    editorModeDefault: z.enum(['edit', 'source', 'read']).optional(),
    textDirection: z.enum(['auto', 'rtl', 'ltr']).optional(),
    showToolbar: z.boolean().optional(),
    autosaveEnabled: z.boolean().optional(),
    autosaveDelay: z.number().int().min(300).max(5000).optional(),
    dateFormat: z.enum(['short', 'medium', 'long']).optional(),
    versionRetentionCount: z.number().int().min(0).max(1000).optional(),
    versionRetentionDays: z.number().int().min(0).max(3650).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'No changes supplied',
  });

export const updateNoteTitleSchema = z.object({
  title: z.string().trim().min(1).max(300),
  baseVersion: z.number().int().positive().optional(),
});

/* ---------------------------------- Bases --------------------------------- */

const propKey = z.string().regex(/^(title|folder|tags|updatedAt|createdAt|dailyDate|prop:[0-9a-f-]{36})$/);
const baseFilterKey = z.string().regex(/^(title|folder|tags|createdAt|updatedAt|dailyDate|prop:[0-9a-f-]{36})$/);

export const baseFilterSchema = z.object({
  key: baseFilterKey,
  op: z.enum([
    'contains',
    'notContains',
    'equals',
    'notEquals',
    'gt',
    'lt',
    'isEmpty',
    'isNotEmpty',
    'before',
    'after',
  ]),
  value: z.string().max(500).default(''),
});

const summaryKind = z.enum(['count', 'sum', 'avg', 'min', 'max', 'filled']);
const baseViewPortionSchema = z.object({
  folderIds: z.array(uuid).max(2000).nullable().default(null),
  includeSubfolders: z.boolean().default(true),
  view: z.enum(['table', 'cards', 'list', 'calendar', 'gallery', 'board']).default('table'),
  columns: z.array(propKey).max(200).default(['title', 'folder', 'tags', 'updatedAt']),
  columnWidths: z.record(z.string(), z.number().int().min(60).max(900)).default({}),
  filters: z.array(baseFilterSchema).max(30).default([]),
  filterMode: z.enum(['and', 'or']).default('and'),
  sorts: z
    .array(z.object({ key: baseFilterKey, direction: z.enum(['asc', 'desc']) }))
    .max(5)
    .default([]),
  calendarDateKey: baseFilterKey.default('updatedAt'),
  groupBy: z.union([z.literal('none'), baseFilterKey]).default('none'),
  summaries: z.record(z.string(), summaryKind).default({}),
});

export const baseConfigSchema = baseViewPortionSchema.extend({
  savedViews: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        name: z.string().trim().min(1).max(80),
        config: baseViewPortionSchema,
      }),
    )
    .max(20)
    .default([]),
  activeViewId: z.string().max(80).nullable().default(null),
});

export const createBaseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).default(''),
  config: baseConfigSchema.optional(),
});

export const updateBaseSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(1000).optional(),
    config: baseConfigSchema.optional(),
    baseVersion: z.number().int().positive().optional(),
  })
  .refine((data) => data.name !== undefined || data.description !== undefined || data.config !== undefined, {
    message: 'No changes supplied',
  });

/* --------------------------------- Canvas --------------------------------- */

const finite = z.number().finite();

export const canvasCardSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum(['note', 'text', 'image', 'link']),
  x: finite,
  y: finite,
  width: finite.min(120).max(4000),
  height: finite.min(60).max(4000),
  color: z.string().max(40).optional(),
  noteId: uuid.optional(),
  text: z.string().max(20000).optional(),
  url: z.string().max(1000).optional(),
  fileName: z.string().max(300).optional(),
  linkUrl: z.string().max(2048).optional(),
  title: z.string().max(300).optional(),
});

export const canvasEdgeSchema = z.object({
  id: z.string().min(1).max(80),
  from: z.string().min(1).max(80),
  to: z.string().min(1).max(80),
  label: z.string().max(120).optional(),
  color: z.string().max(40).optional(),
});

export const canvasGroupSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().max(120).default(''),
  x: finite,
  y: finite,
  width: finite.min(160).max(6000),
  height: finite.min(120).max(6000),
  color: z.string().max(40).optional(),
});

export const canvasDataSchema = z.object({
  cards: z.array(canvasCardSchema).max(500).default([]),
  edges: z.array(canvasEdgeSchema).max(1000).default([]),
  groups: z.array(canvasGroupSchema).max(200).default([]),
  viewport: z
    .object({ x: finite, y: finite, zoom: z.number().min(0.2).max(3) })
    .default({ x: 0, y: 0, zoom: 1 }),
});

export const createCanvasSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

export const updateCanvasSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    data: canvasDataSchema.optional(),
    baseVersion: z.number().int().positive().optional(),
  })
  .refine((data) => data.title !== undefined || data.data !== undefined, {
    message: 'No changes supplied',
  });

/* --------------------------- Import / restore ---------------------------- */

export const importMarkdownSchema = z.object({
  title: z.string().trim().min(1).max(300),
  folderId: uuid.nullable().optional(),
  contentJson: z.object({ type: z.literal('doc') }).passthrough(),
  contentHtml: z.string().max(4_000_000),
});

export const importBatchEntrySchema = z.object({
  path: z.string().max(1000).optional(),
  title: z.string().trim().min(1).max(300),
  contentJson: z.object({ type: z.literal('doc') }).passthrough(),
  contentHtml: z.string().max(4_000_000),
});

export const importBatchSchema = z.object({
  entries: z.array(importBatchEntrySchema).min(1).max(500),
  preserveFolders: z.boolean().default(true),
});

/* --------------------------- Templates & searches ------------------------- */

export const templateContentSchema = z.object({
  contentJson: z.object({ type: z.literal('doc') }).passthrough(),
  contentHtml: z.string().max(4_000_000),
});

export const createTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  ...templateContentSchema.shape,
  isDailyDefault: z.boolean().optional(),
});

export const updateTemplateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(500).optional(),
    contentJson: z.object({ type: z.literal('doc') }).passthrough().optional(),
    contentHtml: z.string().max(4_000_000).optional(),
    isDailyDefault: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: 'No changes supplied' });

export const searchParamsSchema = z.object({
  q: z.string().max(200).default(''),
  folderId: uuid.nullable().optional(),
  includeSubfolders: z.boolean().default(true),
  tagId: uuid.nullable().optional(),
  favorite: z.boolean().optional(),
  hasAttachment: z.boolean().optional(),
  updatedFrom: dateString.optional(),
  updatedTo: dateString.optional(),
  sort: z.enum(['relevance', 'updatedDesc', 'updatedAsc', 'titleAsc']).default('relevance'),
  limit: z.number().int().min(1).max(200).default(60),
});

export const saveSearchSchema = z.object({
  name: z.string().trim().min(1).max(80),
  params: searchParamsSchema,
});

export const bulkActionSchema = z.object({
  noteIds: z.array(uuid).min(1).max(500),
  action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('move'), folderId: uuid }),
    z.object({ type: z.literal('addTags'), tagIds: z.array(uuid).max(50) }),
    z.object({ type: z.literal('removeTags'), tagIds: z.array(uuid).max(50) }),
    z.object({ type: z.literal('delete') }),
    z.object({ type: z.literal('favorite'), value: z.boolean() }),
    z.object({ type: z.literal('pin'), value: z.boolean() }),
    z.object({ type: z.literal('setProperty'), definitionId: uuid, value: z.unknown() }),
  ]),
});

export const exportNotesSchema = z.object({
  noteIds: z.array(uuid).min(1).max(500),
  format: z.enum(['md', 'html']).default('md'),
});

export const restoreBackupSchema = z.object({
  mode: z.enum(['replace', 'merge']).default('merge'),
  backup: z.object({
    format: z.literal('negar-backup-v1'),
    exportedAt: z.string(),
    workspace: z.record(z.string(), z.unknown()),
    settings: z.record(z.string(), z.unknown()).optional(),
    folders: z.array(z.record(z.string(), z.unknown())).max(5000),
    notes: z.array(z.record(z.string(), z.unknown())).max(20000),
    versions: z.array(z.record(z.string(), z.unknown())).max(200000).optional(),
    tags: z.array(z.record(z.string(), z.unknown())).max(1000).optional(),
    propertyDefinitions: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
    noteTags: z.array(z.record(z.string(), z.unknown())).max(200000).optional(),
    noteProperties: z.array(z.record(z.string(), z.unknown())).max(200000).optional(),
    dailyNotes: z.array(z.record(z.string(), z.unknown())).max(20000).optional(),
    attachments: z.array(z.record(z.string(), z.unknown())).max(50000).optional(),
    bases: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
    canvases: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
    canvasAssets: z.array(z.record(z.string(), z.unknown())).max(50000).optional(),
    trashItems: z.array(z.record(z.string(), z.unknown())).max(20000).optional(),
  }),
});

export const dailyRangeSchema = z.object({
  from: dateString,
  to: dateString,
});

export const dateParamSchema = dateString;

export function parseOrThrow<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw result.error;
  }
  return result.data;
}

export { dateString as dateStringSchema, uuid as uuidSchema };

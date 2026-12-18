import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/* -------------------------------------------------------------------------- */
/*                                   Enums                                    */
/* -------------------------------------------------------------------------- */

export const propertyTypeEnum = pgEnum('property_type', [
  'text',
  'number',
  'date',
  'checkbox',
  'select',
  'multiselect',
  'url',
]);

export const trashItemTypeEnum = pgEnum('trash_item_type', ['folder', 'note']);

export const noteVersionTypeEnum = pgEnum('note_version_type', [
  'create',
  'autosave',
  'manual',
  'restore',
  'overwrite',
]);

export const attachmentKindEnum = pgEnum('attachment_kind', ['file', 'image']);

export type PropertyType = (typeof propertyTypeEnum.enumValues)[number];
export type TrashItemType = (typeof trashItemTypeEnum.enumValues)[number];
export type NoteVersionType = (typeof noteVersionTypeEnum.enumValues)[number];
export type AttachmentKind = (typeof attachmentKindEnum.enumValues)[number];

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/* -------------------------------------------------------------------------- */
/*                              Identity & settings                           */
/* -------------------------------------------------------------------------- */

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ...timestamps,
  },
  (table) => [index('workspaces_owner_idx').on(table.ownerId)],
);

export const userSettings = pgTable(
  'user_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    locale: text('locale').notNull().default('fa'),
    calendar: text('calendar').notNull().default('jalali'),
    /* Appearance */
    theme: text('theme').notNull().default('system'),
    accentColor: text('accent_color').notNull().default('teal'),
    density: text('density').notNull().default('comfortable'),
    fontFamily: text('font_family').notNull().default('vazirmatn'),
    fontSize: integer('font_size').notNull().default(16),
    contentWidth: integer('content_width').notNull().default(768),
    /* Editor */
    editorModeDefault: text('editor_mode_default').notNull().default('edit'),
    textDirection: text('text_direction').notNull().default('auto'),
    showToolbar: boolean('show_toolbar').notNull().default(true),
    autosaveEnabled: boolean('autosave_enabled').notNull().default(true),
    autosaveDelay: integer('autosave_delay').notNull().default(900),
    /* Language and dates */
    dateFormat: text('date_format').notNull().default('medium'),
    /* Version history retention (0 = unlimited) */
    versionRetentionCount: integer('version_retention_count').notNull().default(50),
    versionRetentionDays: integer('version_retention_days').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    sql`check (${table.locale} in ('fa', 'en'))`,
    sql`check (${table.calendar} in ('jalali', 'gregorian'))`,
    sql`check (${table.theme} in ('light', 'dark', 'system'))`,
    sql`check (${table.accentColor} in ('teal', 'indigo', 'rose', 'amber', 'emerald'))`,
    sql`check (${table.density} in ('comfortable', 'compact'))`,
    sql`check (${table.editorModeDefault} in ('edit', 'source', 'read'))`,
    sql`check (${table.textDirection} in ('auto', 'rtl', 'ltr'))`,
    sql`check (${table.dateFormat} in ('short', 'medium', 'long'))`,
  ],
);

/* -------------------------------------------------------------------------- */
/*                            Folders and notes                               */
/* -------------------------------------------------------------------------- */

export const folders = pgTable(
  'folders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references((): AnyPgColumn => folders.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    pinned: boolean('pinned').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(1000),
    /** Reserved for structural folders: "inbox" and "daily". */
    systemKey: text('system_key'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('folders_workspace_idx').on(table.workspaceId),
    index('folders_parent_idx').on(table.parentId),
    uniqueIndex('folders_workspace_system_key_idx').on(table.workspaceId, table.systemKey),
  ],
);

export const notes = pgTable(
  'notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    folderId: uuid('folder_id')
      .notNull()
      .references(() => folders.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull(),
    contentHtml: text('content_html').notNull().default(''),
    contentMarkdown: text('content_markdown').notNull().default(''),
    pinned: boolean('pinned').notNull().default(false),
    favorite: boolean('favorite').notNull().default(false),
    icon: text('icon'),
    coverUrl: text('cover_url'),
    remindAt: timestamp('remind_at', { withTimezone: true }),
    sortOrder: integer('sort_order').notNull().default(1000),
    version: integer('version').notNull().default(1),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notes_workspace_idx').on(table.workspaceId),
    index('notes_folder_idx').on(table.folderId),
    index('notes_updated_idx').on(table.workspaceId, table.updatedAt),
    index('notes_deleted_idx').on(table.workspaceId, table.deletedAt),
    index('notes_remind_idx').on(table.workspaceId, table.remindAt),
  ],
);

export const noteVersions = pgTable(
  'note_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull(),
    contentHtml: text('content_html').notNull().default(''),
    contentMarkdown: text('content_markdown').notNull().default(''),
    changeType: noteVersionTypeEnum('change_type').notNull().default('autosave'),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('note_versions_note_version_idx').on(table.noteId, table.version),
    index('note_versions_note_idx').on(table.noteId, table.createdAt),
  ],
);

export const noteLinks = pgTable(
  'note_links',
  {
    sourceNoteId: uuid('source_note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    targetNoteId: uuid('target_note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.sourceNoteId, table.targetNoteId] }),
    index('note_links_target_idx').on(table.targetNoteId),
  ],
);

export const dailyNotes = pgTable(
  'daily_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    noteId: uuid('note_id')
      .notNull()
      .unique()
      .references(() => notes.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('daily_notes_workspace_date_idx').on(table.workspaceId, table.date),
    index('daily_notes_workspace_idx').on(table.workspaceId),
  ],
);

/* -------------------------------------------------------------------------- */
/*                            Tags and properties                             */
/* -------------------------------------------------------------------------- */

export const tags = pgTable(
  'tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('#0f766e'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('tags_workspace_name_idx').on(table.workspaceId, table.name)],
);

export const noteTags = pgTable(
  'note_tags',
  {
    noteId: uuid('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.noteId, table.tagId] }),
    index('note_tags_tag_idx').on(table.tagId),
  ],
);

export const propertyDefinitions = pgTable(
  'property_definitions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: propertyTypeEnum('type').notNull(),
    options: jsonb('options').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('property_definitions_workspace_name_idx').on(table.workspaceId, table.name)],
);

export const noteProperties = pgTable(
  'note_properties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    definitionId: uuid('definition_id')
      .notNull()
      .references(() => propertyDefinitions.id, { onDelete: 'cascade' }),
    value: jsonb('value').$type<unknown>(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('note_properties_note_definition_idx').on(table.noteId, table.definitionId),
    index('note_properties_definition_idx').on(table.definitionId),
  ],
);

/* -------------------------------------------------------------------------- */
/*                         Attachments and trash                              */
/* -------------------------------------------------------------------------- */

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    mimeType: text('mime_type').notNull().default('application/octet-stream'),
    sizeBytes: integer('size_bytes').notNull(),
    kind: attachmentKindEnum('kind').notNull().default('file'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('attachments_note_idx').on(table.noteId),
    index('attachments_workspace_idx').on(table.workspaceId),
  ],
);

export const trashItems = pgTable(
  'trash_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    itemType: trashItemTypeEnum('item_type').notNull(),
    itemId: uuid('item_id').notNull(),
    name: text('name').notNull(),
    originalParentId: uuid('original_parent_id'),
    deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('trash_items_item_idx').on(table.itemType, table.itemId),
    index('trash_items_workspace_idx').on(table.workspaceId, table.deletedAt),
  ],
);

/* -------------------------------------------------------------------------- */
/*                         Bases (dynamic note views)                         */
/* -------------------------------------------------------------------------- */

export const bases = pgTable(
  'bases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** Saved view configuration: view type, filters, sorts, columns, folder scope. */
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    version: integer('version').notNull().default(1),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (table) => [index('bases_workspace_idx').on(table.workspaceId, table.updatedAt)],
);

/* -------------------------------------------------------------------------- */
/*                                   Canvas                                   */
/* -------------------------------------------------------------------------- */

export const canvases = pgTable(
  'canvases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** Cards, edges and viewport (pan/zoom). */
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    version: integer('version').notNull().default(1),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (table) => [index('canvases_workspace_idx').on(table.workspaceId, table.updatedAt)],
);

export const canvasAssets = pgTable(
  'canvas_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    mimeType: text('mime_type').notNull().default('application/octet-stream'),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('canvas_assets_workspace_idx').on(table.workspaceId)],
);

/* -------------------------------------------------------------------------- */
/*                      Templates and saved searches                          */
/* -------------------------------------------------------------------------- */

export const noteTemplates = pgTable(
  'note_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull().default({}),
    contentHtml: text('content_html').notNull().default(''),
    contentMarkdown: text('content_markdown').notNull().default(''),
    isDailyDefault: boolean('is_daily_default').notNull().default(false),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('note_templates_workspace_name_idx').on(table.workspaceId, table.name)],
);

export const savedSearches = pgTable(
  'saved_searches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('saved_searches_workspace_user_name_idx').on(table.workspaceId, table.userId, table.name),
    index('saved_searches_workspace_idx').on(table.workspaceId, table.userId),
  ],
);

/* -------------------------------------------------------------------------- */
/*                              Inferred types                                */
/* -------------------------------------------------------------------------- */

export type UserRow = typeof users.$inferSelect;
export type WorkspaceRow = typeof workspaces.$inferSelect;
export type UserSettingsRow = typeof userSettings.$inferSelect;
export type FolderRow = typeof folders.$inferSelect;
export type NoteRow = typeof notes.$inferSelect;
export type NoteVersionRow = typeof noteVersions.$inferSelect;
export type TagRow = typeof tags.$inferSelect;
export type PropertyDefinitionRow = typeof propertyDefinitions.$inferSelect;
export type NotePropertyRow = typeof noteProperties.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;
export type DailyNoteRow = typeof dailyNotes.$inferSelect;
export type TrashItemRow = typeof trashItems.$inferSelect;
export type BaseRow = typeof bases.$inferSelect;
export type CanvasRow = typeof canvases.$inferSelect;
export type CanvasAssetRow = typeof canvasAssets.$inferSelect;
export type NoteTemplateRow = typeof noteTemplates.$inferSelect;
export type SavedSearchRow = typeof savedSearches.$inferSelect;

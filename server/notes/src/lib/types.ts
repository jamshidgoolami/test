/* Shared domain and API types used by both server services and client components. */

export type Locale = 'fa' | 'en';
export type CalendarKind = 'jalali' | 'gregorian';
export type EditorMode = 'edit' | 'source' | 'read';

export interface TiptapNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  [key: string]: unknown;
}

export interface TiptapDoc {
  type: 'doc';
  content?: TiptapNode[];
  [key: string]: unknown;
}

export const EMPTY_DOC: TiptapDoc = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
};

export interface UserDTO {
  id: string;
  name: string;
  email: string;
}

export interface WorkspaceDTO {
  id: string;
  name: string;
}

export type ThemeKind = 'light' | 'dark' | 'system';
export type AccentColorKind = 'teal' | 'indigo' | 'rose' | 'amber' | 'emerald';
export type DensityKind = 'comfortable' | 'compact';
export type FontFamilyKind = 'vazirmatn' | 'inter' | 'system';
export type EditorTextDirection = 'auto' | 'rtl' | 'ltr';
export type DateFormatKind = 'short' | 'medium' | 'long';

export interface UserSettingsDTO {
  locale: Locale;
  calendar: CalendarKind;
  theme: ThemeKind;
  accentColor: AccentColorKind;
  density: DensityKind;
  fontFamily: FontFamilyKind;
  fontSize: number;
  contentWidth: number;
  editorModeDefault: EditorMode;
  textDirection: EditorTextDirection;
  showToolbar: boolean;
  autosaveEnabled: boolean;
  autosaveDelay: number;
  dateFormat: DateFormatKind;
  versionRetentionCount: number;
  versionRetentionDays: number;
}

export interface FolderDTO {
  id: string;
  parentId: string | null;
  name: string;
  pinned: boolean;
  sortOrder: number;
  systemKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NoteSummaryDTO {
  id: string;
  folderId: string;
  title: string;
  pinned: boolean;
  favorite: boolean;
  icon?: string | null;
  coverUrl?: string | null;
  remindAt?: string | null;
  sortOrder: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  dailyDate: string | null;
  tags?: TagDTO[];
}

export interface TagDTO {
  id: string;
  name: string;
  color: string;
  noteCount?: number;
  createdAt: string;
}

export interface PropertyDefinitionDTO {
  id: string;
  name: string;
  type: PropertyTypeDTO;
  options: string[];
  createdAt: string;
}

export type PropertyTypeDTO =
  | 'text'
  | 'number'
  | 'date'
  | 'checkbox'
  | 'select'
  | 'multiselect'
  | 'url';

export interface NotePropertyDTO {
  id: string;
  definitionId: string;
  name: string;
  type: PropertyTypeDTO;
  options: string[];
  value: unknown;
}

export interface AttachmentDTO {
  id: string;
  noteId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'file' | 'image';
  url: string;
  createdAt: string;
}

export interface LinkStateDTO {
  noteId: string;
  title: string;
  missing: boolean;
  deleted: boolean;
}

export interface NoteDetailDTO {
  id: string;
  folderId: string;
  title: string;
  contentJson: TiptapDoc;
  contentHtml: string;
  contentMarkdown: string;
  pinned: boolean;
  favorite: boolean;
  icon?: string | null;
  coverUrl?: string | null;
  remindAt?: string | null;
  sortOrder: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  dailyDate: string | null;
  tags: TagDTO[];
  properties: NotePropertyDTO[];
  attachments: AttachmentDTO[];
  links: LinkStateDTO[];
}

export interface NoteSearchResultDTO extends NoteSummaryDTO {
  snippet: string;
  folderPath: string[];
  /** Which places matched: title, content, folder, tag, property, attachment. */
  matches?: string[];
  matchedNames?: string[];
}

export interface BacklinkDTO {
  noteId: string;
  title: string;
  folderId: string;
  folderPath: string[];
  updatedAt: string;
  snippet: string;
}

export interface SearchParamsDTO {
  q: string;
  folderId?: string | null;
  includeSubfolders: boolean;
  tagId?: string | null;
  favorite?: boolean;
  hasAttachment?: boolean;
  updatedFrom?: string;
  updatedTo?: string;
  sort: 'relevance' | 'updatedDesc' | 'updatedAsc' | 'titleAsc';
  limit: number;
}

export interface SavedSearchDTO {
  id: string;
  name: string;
  params: SearchParamsDTO;
  createdAt: string;
  updatedAt: string;
}

export interface NoteTemplateDTO {
  id: string;
  name: string;
  description: string;
  contentJson: TiptapDoc;
  contentHtml: string;
  contentMarkdown: string;
  isDailyDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReminderDTO {
  noteId: string;
  title: string;
  kind: 'note' | 'property';
  label: string;
  dueAt: string | null;
}

export interface DailyEntryDTO {
  date: string;
  noteId: string;
  title: string;
}

export interface TrashItemDTO {
  id: string;
  itemType: 'folder' | 'note';
  itemId: string;
  name: string;
  deletedAt: string;
  originalParentId: string | null;
}

export interface WorkspaceSnapshotDTO {
  user: UserDTO;
  workspace: WorkspaceDTO;
  settings: UserSettingsDTO;
  folders: FolderDTO[];
  notes: NoteSummaryDTO[];
  tags: TagDTO[];
  propertyDefinitions: PropertyDefinitionDTO[];
  trashCount: number;
  /** Server-side capabilities derived from the NetWatch session. */
  permissions?: { read: boolean; write: boolean };
}

export interface NoteVersionDTO {
  id: string;
  version: number;
  title: string;
  changeType: 'create' | 'autosave' | 'manual' | 'restore' | 'overwrite';
  createdAt: string;
}

export interface NoteVersionDetailDTO extends NoteVersionDTO {
  noteId: string;
  contentJson: TiptapDoc;
  contentHtml: string;
  contentMarkdown: string;
}

/* ---------------------------------- Bases --------------------------------- */

export type BaseViewType = 'table' | 'cards' | 'list' | 'calendar' | 'gallery' | 'board';
export type BaseSummaryKind = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'filled';
export interface BaseSavedViewDTO {
  id: string;
  name: string;
  config: Omit<BaseConfigDTO, 'savedViews' | 'activeViewId'>;
}

export type BaseFilterOperator =
  | 'contains'
  | 'notContains'
  | 'equals'
  | 'notEquals'
  | 'gt'
  | 'lt'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'before'
  | 'after';

export interface BaseFilter {
  key: string;
  op: BaseFilterOperator;
  value?: string;
}

export interface BaseSort {
  key: string;
  direction: 'asc' | 'desc';
}

export interface BaseConfigDTO {
  /** Scope: null means every note in the workspace. */
  folderIds: string[] | null;
  includeSubfolders: boolean;
  view: BaseViewType;
  /** Ordered visible column keys. Keys: title, folder, tags, updatedAt, createdAt, or `prop:<definitionId>`. */
  columns: string[];
  columnWidths: Record<string, number>;
  filters: BaseFilter[];
  /** Combine filters with AND (all) or OR (any). */
  filterMode: 'and' | 'or';
  sorts: BaseSort[];
  /** Date property used by the calendar view (`prop:<id>`, `createdAt`, `updatedAt`, or `dailyDate`). */
  calendarDateKey: string;
  /** Group rows by folder, tag, date or property; 'none' disables grouping. */
  groupBy: string;
  /** Footer/group summary per column key. */
  summaries: Record<string, BaseSummaryKind>;
  savedViews: BaseSavedViewDTO[];
  activeViewId: string | null;
}

export interface BaseDTO {
  id: string;
  name: string;
  description: string;
  config: BaseConfigDTO;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BaseRowDTO {
  id: string;
  title: string;
  folderId: string;
  folderPath: string[];
  icon?: string | null;
  coverUrl?: string | null;
  tags: TagDTO[];
  properties: Record<string, unknown>;
  pinned: boolean;
  favorite: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  dailyDate: string | null;
}

/* --------------------------------- Canvas --------------------------------- */

export type CanvasCardType = 'note' | 'text' | 'image' | 'link';

export interface CanvasCardDTO {
  id: string;
  type: CanvasCardType;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  /** note card */
  noteId?: string;
  /** text card */
  text?: string;
  /** image card */
  url?: string;
  fileName?: string;
  /** link card */
  linkUrl?: string;
  title?: string;
}

export interface CanvasEdgeDTO {
  id: string;
  from: string;
  to: string;
  label?: string;
  color?: string;
}

export interface CanvasViewportDTO {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasGroupDTO {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

export interface CanvasDataDTO {
  cards: CanvasCardDTO[];
  edges: CanvasEdgeDTO[];
  groups?: CanvasGroupDTO[];
  viewport: CanvasViewportDTO;
}

export interface CanvasDTO {
  id: string;
  title: string;
  data: CanvasDataDTO;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CanvasAssetDTO {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface DailyEnsureResultDTO {
  note: NoteDetailDTO;
  created: boolean;
  restored: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface RoleContext {
  userId: string;
  workspaceId: string;
  locale: Locale;
  calendar: CalendarKind;
}

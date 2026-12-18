import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import {
  dailyNotes,
  folders,
  notes,
  userSettings,
  users,
  workspaces,
} from '../db/schema';
import { AppError } from '../errors';
import { listPropertyDefinitions } from './properties';
import { DEFAULT_SETTINGS, ensureInboxFolder, folderDto, iso, noteSummaryDto, settingsToDto, untitled } from './shared';
import { listTags } from './tags';
import { countTrash } from './trash';
import type {
  CalendarKind,
  Locale,
  RoleContext,
  UserSettingsDTO,
  WorkspaceSnapshotDTO,
} from '../types';

const DEFAULT_EMAIL = () => process.env.DEFAULT_USER_EMAIL || 'demo@negar.local';
const DEFAULT_NAME = () => process.env.DEFAULT_USER_NAME || 'Negar User';

/**
 * Idempotently creates the default local user, workspace, settings and inbox folder.
 * Safe to call concurrently and at every startup.
 */
export async function ensureDefaultWorkspace(): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('negar_default_workspace')::bigint)`);
    const email = DEFAULT_EMAIL();

    let [user] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) {
      const [created] = await tx.insert(users).values({ email, name: DEFAULT_NAME() }).returning();
      user = created;
    }

    let [workspace] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.ownerId, user.id))
      .orderBy(asc(workspaces.createdAt))
      .limit(1);
    if (!workspace) {
      const [created] = await tx
        .insert(workspaces)
        .values({ name: 'فضای کاری من', ownerId: user.id })
        .returning();
      workspace = created;
    }

    const [settings] = await tx
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, user.id))
      .limit(1);
    if (!settings) {
      await tx.insert(userSettings).values({ userId: user.id, locale: 'fa', calendar: 'jalali' });
    }

    await ensureInboxFolder(tx, workspace.id, 'fa');
  });
}

let defaultWorkspaceReady: Promise<void> | null = null;

/** Runs the default-workspace bootstrap once per server process instead of on every request. */
function ensureDefaultWorkspaceOnce(): Promise<void> {
  if (!defaultWorkspaceReady) {
    defaultWorkspaceReady = ensureDefaultWorkspace().catch((error) => {
      defaultWorkspaceReady = null;
      throw error;
    });
  }
  return defaultWorkspaceReady;
}

export function resetDefaultWorkspaceCache(): void {
  defaultWorkspaceReady = null;
}

export async function getDefaultContext(): Promise<RoleContext> {
  await ensureDefaultWorkspaceOnce();
  const [user] = await db.select().from(users).where(eq(users.email, DEFAULT_EMAIL())).limit(1);
  if (!user) throw new AppError('NOT_INITIALIZED', 'Default workspace is not initialised', 500);
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.ownerId, user.id))
    .orderBy(asc(workspaces.createdAt))
    .limit(1);
  if (!workspace) throw new AppError('NOT_INITIALIZED', 'Default workspace is not initialised', 500);
  const [settings] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, user.id))
    .limit(1);
  const dto = settings ? settingsToDto(settings) : DEFAULT_SETTINGS;
  return {
    userId: user.id,
    workspaceId: workspace.id,
    locale: dto.locale,
    calendar: dto.calendar,
  };
}

/** Lightweight settings read for the root layout (language, direction, theme before paint). */
export async function getDefaultSettings(): Promise<UserSettingsDTO> {
  const ctx = await getDefaultContext();
  const [row] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, ctx.userId))
    .limit(1);
  return row ? settingsToDto(row) : { ...DEFAULT_SETTINGS, locale: ctx.locale, calendar: ctx.calendar };
}

export async function getWorkspaceSnapshot(ctx: RoleContext): Promise<WorkspaceSnapshotDTO> {
  // All snapshot queries are independent; run them together to keep bootstrap fast.
  const [[user], [workspace], [settingsRow], folderRows, noteRows, tagList, definitions, trashCount] =
    await Promise.all([
      db.select().from(users).where(eq(users.id, ctx.userId)).limit(1),
      db.select().from(workspaces).where(eq(workspaces.id, ctx.workspaceId)).limit(1),
      db.select().from(userSettings).where(eq(userSettings.userId, ctx.userId)).limit(1),
      db
        .select()
        .from(folders)
        .where(and(eq(folders.workspaceId, ctx.workspaceId), isNull(folders.deletedAt)))
        .orderBy(asc(folders.sortOrder), asc(folders.createdAt)),
      db
        .select({ note: notes, dailyDate: dailyNotes.date })
        .from(notes)
        .leftJoin(dailyNotes, eq(dailyNotes.noteId, notes.id))
        .where(and(eq(notes.workspaceId, ctx.workspaceId), isNull(notes.deletedAt)))
        .orderBy(asc(notes.sortOrder), asc(notes.createdAt)),
      listTags(ctx),
      listPropertyDefinitions(ctx),
      countTrash(ctx),
    ]);
  if (!user || !workspace) throw new AppError('NOT_INITIALIZED', 'Workspace is not initialised', 500);
  const settings: UserSettingsDTO = settingsRow
    ? settingsToDto(settingsRow)
    : { ...DEFAULT_SETTINGS, locale: ctx.locale, calendar: ctx.calendar };

  return {
    user: { id: user.id, name: user.name, email: user.email },
    workspace: { id: workspace.id, name: workspace.name },
    settings,
    folders: folderRows.map(folderDto),
    notes: noteRows.map(({ note, dailyDate }) => noteSummaryDto(note, dailyDate ?? null)),
    tags: tagList,
    propertyDefinitions: definitions,
    trashCount,
  };
}

export async function updateSettings(
  ctx: RoleContext,
  input: Partial<UserSettingsDTO>,
): Promise<UserSettingsDTO> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, ctx.userId))
      .limit(1);
    const patch = { ...input };
    if (!existing) {
      const [created] = await tx
        .insert(userSettings)
        .values({
          userId: ctx.userId,
          locale: patch.locale ?? 'fa',
          calendar: patch.calendar ?? 'jalali',
          ...sanitizeSettingsPatch(patch),
        })
        .returning();
      return settingsToDto(created);
    }
    const [updated] = await tx
      .update(userSettings)
      .set({
        ...(input.locale !== undefined ? { locale: input.locale } : {}),
        ...(input.calendar !== undefined ? { calendar: input.calendar } : {}),
        ...sanitizeSettingsPatch(patch),
        updatedAt: new Date(),
      })
      .where(eq(userSettings.id, existing.id))
      .returning();
    return settingsToDto(updated);
  });
}

/** Picks only the persisted appearance/editor columns present in the patch. */
function sanitizeSettingsPatch(patch: Partial<UserSettingsDTO>) {
  const next: Record<string, unknown> = {};
  const keys: Array<keyof UserSettingsDTO> = [
    'theme',
    'accentColor',
    'density',
    'fontFamily',
    'fontSize',
    'contentWidth',
    'editorModeDefault',
    'textDirection',
    'showToolbar',
    'autosaveEnabled',
    'autosaveDelay',
    'dateFormat',
    'versionRetentionCount',
    'versionRetentionDays',
  ];
  for (const key of keys) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  return next;
}

export function defaultUntitledForLocale(locale: Locale) {
  return untitled(locale);
}

export async function ensureTestWorkspace(options?: {
  locale?: Locale;
  calendar?: CalendarKind;
}): Promise<RoleContext> {
  const locale = options?.locale ?? 'fa';
  const calendar = options?.calendar ?? (locale === 'fa' ? 'jalali' : 'gregorian');
  const suffix = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email: `test-${suffix}@negar.local`, name: `Test User ${suffix}` })
      .returning();
    const [workspace] = await tx
      .insert(workspaces)
      .values({ name: `Test Workspace ${suffix}`, ownerId: user.id })
      .returning();
    await tx.insert(userSettings).values({ userId: user.id, locale, calendar });
    await ensureInboxFolder(tx, workspace.id, locale);
    return { userId: user.id, workspaceId: workspace.id, locale, calendar };
  });
}

export const workspaceHelpers = { iso };

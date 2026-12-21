import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import {
  dailyNotes,
  folders,
  noteTags,
  notes,
  tags,
  userSettings,
  users,
  workspaces,
} from '../db/schema';
import { AppError } from '../errors';
import { listPropertyDefinitions } from './properties';
import { DEFAULT_SETTINGS, ensureInboxFolder, folderDto, iso, noteSummaryDto, settingsToDto, tagDto, untitled } from './shared';
import { listTags } from './tags';
import { countTrash } from './trash';
import { getNotesIdentity } from '../request-context';
import { logEvent } from '../../../../logger.mjs';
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

const identityReady = new Map<string, Promise<void>>();
let identitySchemaReady: Promise<void> | null = null;

function identityEmail(identity: { username: string }): string {
  return `${identity.username.toLowerCase()}@netwatch.local`;
}

async function ensureIdentitySchema(): Promise<void> {
  if (!identitySchemaReady) {
    identitySchemaReady = db
      .execute(
        sql`CREATE TABLE IF NOT EXISTS negar_identity_migrations (
              name text PRIMARY KEY,
              applied_at timestamptz NOT NULL DEFAULT now(),
              details jsonb
            )`,
      )
      .then(() => undefined)
      .catch((error) => {
        identitySchemaReady = null;
        throw error;
      });
  }
  return identitySchemaReady;
}

/**
 * Creates (idempotently) the Negar user/workspace/settings for the verified
 * NetWatch user. The legacy demo workspace (demo@negar.local) is adopted by the
 * first NetWatch administrator exactly once, so existing notes are not lost.
 */
async function ensureWorkspaceForIdentity(identity: {
  username: string;
  displayName: string;
  role: string;
}): Promise<void> {
  await ensureIdentitySchema();
  const email = identityEmail(identity);
  const displayName = identity.displayName || identity.username;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`negar_identity:${email}`})::bigint)`);
    let [user] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) {
      const [created] = await tx
        .insert(users)
        .values({ email, name: displayName })
        .returning();
      user = created;
    } else if (user.name !== displayName) {
      await tx.update(users).set({ name: displayName }).where(eq(users.id, user.id));
      user = { ...user, name: displayName };
    }

    if (identity.role === 'admin') {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('negar_legacy_workspace')::bigint)`);
      const marker = await tx.execute(
        sql`SELECT name FROM negar_identity_migrations WHERE name = 'legacy-default-workspace' LIMIT 1`,
      );
      const alreadyMigrated = ((marker.rows ?? []) as Array<{ name: string }>).length > 0;
      if (!alreadyMigrated) {
        const legacyEmail = DEFAULT_EMAIL();
        const [legacy] = await tx.select().from(users).where(eq(users.email, legacyEmail)).limit(1);
        if (legacy && legacy.id !== user.id) {
          const legacyWorkspaces = await tx
            .select()
            .from(workspaces)
            .where(eq(workspaces.ownerId, legacy.id))
            .orderBy(asc(workspaces.createdAt));
          if (legacyWorkspaces.length > 0) {
            await tx
              .update(workspaces)
              .set({ ownerId: user.id, updatedAt: new Date() })
              .where(eq(workspaces.ownerId, legacy.id));
            const [legacySettings] = await tx
              .select()
              .from(userSettings)
              .where(eq(userSettings.userId, legacy.id))
              .limit(1);
            if (legacySettings) {
              await tx.delete(userSettings).where(eq(userSettings.userId, user.id));
              await tx.update(userSettings).set({ userId: user.id }).where(eq(userSettings.id, legacySettings.id));
            }
            await tx.update(notes).set({ createdById: user.id }).where(eq(notes.createdById, legacy.id));
            await tx.update(notes).set({ updatedById: user.id }).where(eq(notes.updatedById, legacy.id));
            await tx.delete(users).where(eq(users.id, legacy.id));
            await tx.execute(
              sql`INSERT INTO negar_identity_migrations (name, details)
                  VALUES ('legacy-default-workspace', ${JSON.stringify({
                    from: legacyEmail,
                    to: email,
                    username: identity.username,
                    workspaces: legacyWorkspaces.length,
                  })}::jsonb)
                  ON CONFLICT (name) DO NOTHING`,
            );
            try {
              logEvent('info', 'notes_legacy_workspace_migrated', {
                from: legacyEmail,
                to: email,
                username: identity.username,
                workspaces: legacyWorkspaces.length,
              });
            } catch {
              /* audit logging must not block workspace adoption */
            }
          }
        }
      }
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
    const locale = settings?.locale === 'en' ? 'en' : 'fa';
    await ensureInboxFolder(tx, workspace.id, locale);
  });
}

function ensureIdentityOnce(identity: { username: string; displayName: string; role: string }): Promise<void> {
  const key = `${identityEmail(identity)}:${identity.role}`;
  let ready = identityReady.get(key);
  if (!ready) {
    ready = ensureWorkspaceForIdentity(identity).catch((error) => {
      identityReady.delete(key);
      throw error;
    });
    identityReady.set(key, ready);
  }
  return ready;
}

export function resetDefaultWorkspaceCache(): void {
  identityReady.clear();
}

export async function getDefaultContext(): Promise<RoleContext> {
  const identity = getNotesIdentity();
  if (!identity?.username) {
    throw new AppError('UNAUTHORIZED', 'Authentication is required', 401);
  }
  await ensureIdentityOnce(identity);
  const email = identityEmail(identity);
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!user) throw new AppError('NOT_INITIALIZED', 'Workspace is not initialised', 500);
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.ownerId, user.id))
    .orderBy(asc(workspaces.createdAt))
    .limit(1);
  if (!workspace) throw new AppError('NOT_INITIALIZED', 'Workspace is not initialised', 500);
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

  const noteIds = noteRows.map((row) => row.note.id);
  const noteTagRows = noteIds.length
    ? await db
        .select({ noteId: noteTags.noteId, tag: tags })
        .from(noteTags)
        .innerJoin(tags, eq(tags.id, noteTags.tagId))
        .where(inArray(noteTags.noteId, noteIds))
    : [];
  const tagsByNote = new Map<string, ReturnType<typeof tagDto>[]>();
  for (const row of noteTagRows) {
    const list = tagsByNote.get(row.noteId) ?? [];
    list.push(tagDto(row.tag));
    tagsByNote.set(row.noteId, list);
  }

  return {
    user: { id: user.id, name: user.name, email: user.email },
    workspace: { id: workspace.id, name: workspace.name },
    settings,
    folders: folderRows.map(folderDto),
    notes: noteRows.map(({ note, dailyDate }) => ({
      ...noteSummaryDto(note, dailyDate ?? null),
      tags: tagsByNote.get(note.id) ?? [],
    })),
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

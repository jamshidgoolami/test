import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from './schema';
import { DATA_DIR } from '../../../../db-constants.js';
import { logError } from '../logger';

/**
 * Embedded, in-process PostgreSQL (PGlite) for the notes module.
 * Data is stored next to the main SQLite database in data/notes-pg, so the
 * application stays fully offline and no external database server is needed.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const notesRoot = path.resolve(here, '../../..');
const dataDir = path.resolve(process.env.NOTES_PG_DIR || path.join(DATA_DIR, 'notes-pg'));

fs.mkdirSync(dataDir, { recursive: true });

// Notes uploads and PDF fonts live inside the main data directory / module folder.
if (!process.env.STORAGE_LOCAL_DIR) {
  process.env.STORAGE_LOCAL_DIR = path.join(DATA_DIR, 'notes-uploads');
}
const fontsDir = path.resolve(notesRoot, 'fonts');
if (!process.env.PDF_FONT_REGULAR) process.env.PDF_FONT_REGULAR = path.join(fontsDir, 'Vazirmatn-Regular.ttf');
if (!process.env.PDF_FONT_BOLD) process.env.PDF_FONT_BOLD = path.join(fontsDir, 'Vazirmatn-Bold.ttf');
if (!process.env.PDF_FONT_MEDIUM) process.env.PDF_FONT_MEDIUM = path.join(fontsDir, 'Vazirmatn-Medium.ttf');

let pglite = new PGlite(dataDir);
await pglite.waitReady;

export let db = drizzle(pglite, { schema });

async function applyMigrations(instance: PGlite = pglite) {
  await instance.exec(`
    CREATE TABLE IF NOT EXISTS __app_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const migrationsDir = path.resolve(notesRoot, 'drizzle');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const appliedRows = await instance.query<{ name: string }>('SELECT name FROM __app_migrations');
  const applied = new Set(appliedRows.rows.map((row) => row.name));
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await instance.exec('BEGIN');
    try {
      await instance.exec(sql);
      await instance.query('INSERT INTO __app_migrations (name) VALUES ($1)', [file]);
      await instance.exec('COMMIT');
    } catch (error) {
      await instance.exec('ROLLBACK');
      logError('notes.migrate', error, { file });
      throw error;
    }
  }
}

await applyMigrations();

/** Effective PGlite data directory (NOTES_PG_DIR or DATA_DIR/notes-pg). */
export function notesDataDir(): string {
  return dataDir;
}

/** Official, checkpointed PGlite snapshot as an uncompressed tar archive. */
export async function dumpNotesDatabaseTar(): Promise<Buffer> {
  const blob = await pglite.dumpDataDir('none');
  return Buffer.from(await blob.arrayBuffer());
}

/** Closes the live embedded database before files are replaced. */
export async function closeNotesDatabase(): Promise<void> {
  if (!pglite.closed) await pglite.close();
}

/**
 * Reopens PGlite from the data directory, optionally loading a tar snapshot
 * into a fresh directory. The exported `db`/`pglite` bindings are updated so
 * every service keeps using the restored database.
 */
export async function openNotesDatabase(tar?: Buffer): Promise<void> {
  if (!pglite.closed) await pglite.close();
  let next: PGlite;
  if (tar) {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const blob = new Blob([new Uint8Array(tar)]);
    next = new PGlite(dataDir, { loadDataDir: blob });
  } else {
    fs.mkdirSync(dataDir, { recursive: true });
    next = new PGlite(dataDir);
  }
  await next.waitReady;
  pglite = next;
  db = drizzle(pglite, { schema });
  await applyMigrations(pglite);
}

export { pglite };
export const pool = pglite;

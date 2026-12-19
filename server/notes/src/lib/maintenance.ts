import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../../../db-constants.js';
import { workspaceServiceReset } from './services/workspace-reset';

/** Directory that holds local attachments (STORAGE_LOCAL_DIR or DATA_DIR/notes-uploads). */
export function notesUploadsDir(): string {
  return path.resolve(process.env.STORAGE_LOCAL_DIR || path.join(DATA_DIR, 'notes-uploads'));
}

function notesPgDir(): string {
  return path.resolve(process.env.NOTES_PG_DIR || path.join(DATA_DIR, 'notes-pg'));
}

/** Copies the tar snapshot and upload files into a backup working directory. */
export async function dumpNotesForBackup(targetDir: string): Promise<{
  db: { file: string; size: number; sha256: string } | null;
  uploads: Array<{ name: string; size: number; sha256: string }>;
}> {
  const crypto = await import('node:crypto');
  const sha256 = (file: string) => {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.allocUnsafe(1024 * 1024);
      let read: number;
      while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, read));
    } finally {
      fs.closeSync(fd);
    }
    return hash.digest('hex');
  };

  const notesRoot = path.join(targetDir, 'notes');
  fs.mkdirSync(path.join(notesRoot, 'uploads'), { recursive: true, mode: 0o700 });

  let dbEntry: { file: string; size: number; sha256: string } | null = null;
  const pgDir = notesPgDir();
  if (fs.existsSync(path.join(pgDir, 'PG_VERSION'))) {
    const client = await import('./db/client');
    // Ensure the official snapshot uses the active instance for this data dir.
    const tar = await client.dumpNotesDatabaseTar();
    const rel = 'notes/notes-pg.tar';
    const full = path.join(targetDir, rel);
    fs.writeFileSync(full, tar, { mode: 0o600 });
    dbEntry = { file: rel, size: tar.length, sha256: sha256(full) };
  }

  const uploads: Array<{ name: string; size: number; sha256: string }> = [];
  const root = notesUploadsDir();
  const walk = (dir: string, relBase: string) => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.endsWith('.tmp') || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      const rel = path.posix.join(relBase, entry.name);
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile()) {
        const dest = path.join(notesRoot, 'uploads', rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
        fs.copyFileSync(full, dest);
        try {
          fs.chmodSync(dest, 0o600);
        } catch {
          /* ignore */
        }
        uploads.push({ name: rel, size: fs.statSync(dest).size, sha256: sha256(dest) });
      }
    }
  };
  walk(root, '');
  return { db: dbEntry, uploads };
}

/** Closes the live PGlite connection after waiting for in-flight notes requests. */
export async function stopNotesForRestore(): Promise<void> {
  const client = await import('./db/client');
  await client.closeNotesDatabase();
  workspaceServiceReset();
}

/** Reopens PGlite (with an optional tar snapshot) and resets workspace caches. */
export async function startNotesAfterRestore(tar?: Buffer): Promise<void> {
  const client = await import('./db/client');
  await client.openNotesDatabase(tar);
  workspaceServiceReset();
}

export function notesDatabaseSnapshotPresent(): boolean {
  return fs.existsSync(path.join(notesPgDir(), 'PG_VERSION'));
}

/**
 * Full NetWatch backup/restore must include the notes PGlite database and
 * notes uploads. Runs against a real server and isolated temp DATA_DIR.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { useTempDataDir, cleanupDir, startServer, api } from '../helpers.mjs';

const dir = useTempDataDir('backup-notes');
let srv;
let noteId;
let attachmentUrl;
const originalTitle = 'یادداشت اصلی پشتیبان';
const originalText = 'متن اصلی که باید برگردد';
let versionsBefore = 0;

const DOC = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

async function upload(text, name = 'note-attachment.txt') {
  const form = new FormData();
  form.append('file', new File([Buffer.from(text)], name, { type: 'text/plain' }));
  const response = await fetch(`${srv.base}/api/negar/notes/${noteId}/attachments`, {
    method: 'POST',
    headers: {
      cookie: srv.session.cookie,
      'x-csrf-token': srv.session.csrf,
      origin: srv.base,
    },
    body: form,
  });
  assert.equal(response.status, 201);
  return (await response.json()).attachment;
}

function oldCopyName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `netwatch-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${crypto.randomBytes(3).toString('hex')}`;
}

before(async () => {
  srv = await startServer({ dataDir: dir, engine: false });
});

after(async () => {
  await srv?.stop();
  cleanupDir(dir);
});

test('full backup contains notes PGlite database and uploads, and restore reverts notes and attachments', async () => {
  const created = await api(srv.base, 'POST', '/api/negar/notes', { title: 'موقت' });
  assert.equal(created.status, 201);
  noteId = created.data.note.id;
  const saved = await api(srv.base, 'PATCH', `/api/negar/notes/${noteId}`, {
    title: originalTitle,
    contentJson: DOC(originalText),
    contentHtml: `<p>${originalText}</p>`,
    baseVersion: 1,
    saveType: 'manual',
  });
  assert.equal(saved.status, 200);
  const attachment = await upload('محتوای پیوست اصلی', 'original.txt');
  attachmentUrl = attachment.url;
  const versions = await api(srv.base, 'GET', `/api/negar/notes/${noteId}/versions`);
  versionsBefore = versions.data.versions.length;

  const backupRes = await api(srv.base, 'POST', '/api/system/backups', { includeMbtiles: false, keep: 20 });
  assert.equal(backupRes.status, 201, JSON.stringify(backupRes.data));
  const manifest = backupRes.data.manifest;
  assert.ok(manifest.notes, 'manifest must include notes');
  assert.ok(manifest.notes.db, 'manifest must include notes database entry');
  assert.equal(manifest.notes.db.file, 'notes/notes-pg.tar');
  assert.match(manifest.notes.db.sha256, /^[a-f0-9]{64}$/);
  assert.equal(manifest.notes.uploads.length, 1);
  assert.equal(manifest.notes.uploads[0].name, manifest.notes.uploads[0].name.replace(/^\/+/, ''));
  const backupDir = path.join(dir, 'backups', backupRes.data.name);
  assert.ok(fs.existsSync(path.join(backupDir, manifest.notes.uploads[0].name ? manifest.notes.db.file : '')), 'notes tar stored');
  assert.ok(fs.existsSync(path.join(backupDir, 'notes', 'uploads', manifest.notes.uploads[0].name)), 'notes upload stored');

  const verify = await api(srv.base, 'POST', '/api/system/backups/verify', { name: backupRes.data.name });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.notes.db.sha256, manifest.notes.db.sha256);

  // Mutate note and attachments after backup.
  const updated = await api(srv.base, 'PATCH', `/api/negar/notes/${noteId}`, {
    title: 'عنوان تغییرکرده',
    contentJson: DOC('متن تغییرکرده'),
    contentHtml: '<p>متن تغییرکرده</p>',
    baseVersion: 2,
    saveType: 'manual',
  });
  assert.equal(updated.status, 200);
  const removed = await api(srv.base, 'DELETE', `/api/negar/attachments/${attachment.id}`);
  assert.equal(removed.status, 200);
  await upload('پیوست جدید بعد از پشتیبان', 'new.txt');

  const restore = await api(srv.base, 'POST', '/api/system/backups/restore', { name: backupRes.data.name });
  assert.equal(restore.status, 200, JSON.stringify(restore.data));
  assert.equal(restore.data.restored, true);
  assert.equal(restore.data.notes.db, true);
  assert.equal(restore.data.notes.uploads, 1);

  const fetched = await api(srv.base, 'GET', `/api/negar/notes/${noteId}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.note.title, originalTitle);
  assert.equal(fetched.data.note.version, 2);
  assert.equal(fetched.data.note.contentMarkdown, originalText);
  const restoredVersions = await api(srv.base, 'GET', `/api/negar/notes/${noteId}/versions`);
  assert.equal(restoredVersions.data.versions.length, versionsBefore);

  const content = await fetch(`${srv.base}${attachmentUrl}`, { headers: { cookie: srv.session.cookie } });
  assert.equal(content.status, 200);
  assert.equal(await content.text(), 'محتوای پیوست اصلی');
  const attachments = await api(srv.base, 'GET', `/api/negar/notes/${noteId}/attachments`);
  assert.equal(attachments.data.attachments.length, 1);
  assert.equal(attachments.data.attachments[0].id, attachment.id);
});

test('tampered notes checksum is rejected by verify and restore', async () => {
  const backupRes = await api(srv.base, 'POST', '/api/system/backups', { includeMbtiles: false, keep: 20 });
  assert.equal(backupRes.status, 201);
  const manifest = backupRes.data.manifest;
  const backupDir = path.join(dir, 'backups', backupRes.data.name);
  const tarPath = path.join(backupDir, manifest.notes.db.file);
  const bytes = fs.readFileSync(tarPath);
  bytes[Math.floor(bytes.length / 2)] ^= 0xff;
  fs.writeFileSync(tarPath, bytes);

  const verify = await api(srv.base, 'POST', '/api/system/backups/verify', { name: backupRes.data.name });
  assert.equal(verify.status, 400);
  assert.equal(verify.data.ok, false);
  assert.ok(verify.data.errors.some((e) => e.includes('checksum') && e.includes('نگار')));

  const restore = await api(srv.base, 'POST', '/api/system/backups/restore', { name: backupRes.data.name });
  assert.equal(restore.status, 400);
  const fetched = await api(srv.base, 'GET', `/api/negar/notes/${noteId}`);
  assert.equal(fetched.data.note.title, originalTitle);
});

test('legacy backup without notes section restores without touching current notes', async () => {
  const backupRes = await api(srv.base, 'POST', '/api/system/backups', { includeMbtiles: false, keep: 20 });
  assert.equal(backupRes.status, 201);
  const sourceDir = path.join(dir, 'backups', backupRes.data.name);
  const legacyName = oldCopyName();
  const legacyDir = path.join(dir, 'backups', legacyName);
  fs.cpSync(sourceDir, legacyDir, { recursive: true });
  fs.rmSync(path.join(legacyDir, 'notes'), { recursive: true, force: true });
  const manifestPath = path.join(legacyDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  delete manifest.notes;
  manifest.name = legacyName;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  const updated = await api(srv.base, 'PATCH', `/api/negar/notes/${noteId}`, {
    title: 'بعد از پشتیبان قدیمی',
    contentJson: DOC('متن فعلی'),
    contentHtml: '<p>متن فعلی</p>',
    baseVersion: 2,
    saveType: 'manual',
  });
  assert.equal(updated.status, 200);

  const verify = await api(srv.base, 'POST', '/api/system/backups/verify', { name: legacyName });
  assert.equal(verify.status, 200);
  const restore = await api(srv.base, 'POST', '/api/system/backups/restore', { name: legacyName });
  assert.equal(restore.status, 200, JSON.stringify(restore.data));
  assert.equal(restore.data.notes.present, false);

  const fetched = await api(srv.base, 'GET', `/api/negar/notes/${noteId}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.note.title, 'بعد از پشتیبان قدیمی');
});

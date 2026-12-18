/**
 * آزمون یکپارچهٔ ماژول یادداشت‌ها (نگار) روی سرور واقعی.
 * پایگاه‌دادهٔ یادداشت‌ها PGlite است و در پوشهٔ دادهٔ موقت همان آزمون ساخته می‌شود.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir, startServer, api, login } from '../helpers.mjs';

const dir = useTempDataDir('notes-api');
let srv;
let noteId = null;
let folderId = null;
let tagId = null;
let propertyId = null;

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'متن آزمایشی یادداشت' }] }] };

before(async () => {
  srv = await startServer({ dataDir: dir, engine: false });
});

after(async () => {
  await srv.stop();
  cleanupDir(dir);
});

test('notes API requires authentication', async () => {
  const res = await api(srv.base, 'GET', '/api/negar/bootstrap', undefined, { auth: false });
  assert.equal(res.status, 401);
});

test('bootstrap returns the default Persian workspace', async () => {
  const res = await api(srv.base, 'GET', '/api/negar/bootstrap');
  assert.equal(res.status, 200);
  assert.equal(res.data.settings.locale, 'fa');
  assert.equal(res.data.settings.calendar, 'jalali');
  assert.ok(res.data.workspace.id);
  assert.equal(res.data.folders.length, 1);
  assert.equal(res.data.folders[0].systemKey, 'inbox');
  assert.deepEqual(res.data.notes, []);
});

test('create, read, save, version conflict and force save a note', async () => {
  const created = await api(srv.base, 'POST', '/api/negar/notes', { title: 'یادداشت اول' });
  assert.equal(created.status, 201);
  noteId = created.data.note.id;
  assert.equal(created.data.note.title, 'یادداشت اول');
  assert.equal(created.data.note.version, 1);

  const saved = await api(srv.base, 'PATCH', `/api/negar/notes/${noteId}`, {
    title: 'یادداشت اول — ویرایش',
    contentJson: DOC,
    contentHtml: '<p>متن آزمایشی یادداشت</p>',
    baseVersion: 1,
    saveType: 'manual',
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.note.version, 2);
  assert.equal(saved.data.note.contentMarkdown, 'متن آزمایشی یادداشت');

  const fetched = await api(srv.base, 'GET', `/api/negar/notes/${noteId}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.note.title, 'یادداشت اول — ویرایش');
  assert.equal(fetched.data.note.version, 2);

  const conflict = await api(srv.base, 'PATCH', `/api/negar/notes/${noteId}`, {
    title: 'کهنه',
    contentJson: DOC,
    contentHtml: '<p>کهنه</p>',
    baseVersion: 1,
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, 'VERSION_CONFLICT');

  const forced = await api(srv.base, 'PATCH', `/api/negar/notes/${noteId}`, {
    title: 'یادداشت اول — اجباری',
    contentJson: DOC,
    contentHtml: '<p>متن آزمایشی یادداشت</p>',
    baseVersion: 1,
    force: true,
  });
  assert.equal(forced.status, 200);
  assert.equal(forced.data.note.version, 3);

  const versions = await api(srv.base, 'GET', `/api/negar/notes/${noteId}/versions`);
  assert.equal(versions.status, 200);
  assert.ok(versions.data.versions.length >= 2);
});

test('folders, move, tags and properties work', async () => {
  const folder = await api(srv.base, 'POST', '/api/negar/folders', { name: 'پوشهٔ آزمون', parentId: null });
  assert.equal(folder.status, 201);
  folderId = folder.data.folder.id;

  const moved = await api(srv.base, 'POST', '/api/negar/move', {
    itemType: 'note',
    itemId: noteId,
    mode: 'inside',
    targetId: folderId,
  });
  assert.equal(moved.status, 200);
  const detail = await api(srv.base, 'GET', `/api/negar/notes/${noteId}`);
  assert.equal(detail.data.note.folderId, folderId);

  const tag = await api(srv.base, 'POST', '/api/negar/tags', { name: 'آزمایشی', color: '#2563eb' });
  assert.equal(tag.status, 201);
  tagId = tag.data.tag.id;
  const tagged = await api(srv.base, 'PUT', `/api/negar/notes/${noteId}/tags`, { tagIds: [tagId] });
  assert.equal(tagged.status, 200);
  assert.equal(tagged.data.tags[0].name, 'آزمایشی');

  const prop = await api(srv.base, 'POST', '/api/negar/properties', {
    name: 'اولویت',
    type: 'select',
    options: ['کم', 'زیاد'],
  });
  assert.equal(prop.status, 201);
  propertyId = prop.data.definition.id;
  const assigned = await api(srv.base, 'POST', `/api/negar/notes/${noteId}/properties`, {
    definitionId: propertyId,
  });
  assert.equal(assigned.status, 201);
  const valued = await api(srv.base, 'PUT', `/api/negar/notes/${noteId}/properties?definitionId=${propertyId}`, {
    value: 'زیاد',
  });
  assert.equal(valued.status, 200);
  const afterProp = await api(srv.base, 'GET', `/api/negar/notes/${noteId}`);
  assert.ok(afterProp.data.note.properties.some((p) => p.name === 'اولویت' && p.value === 'زیاد'));
});

test('search, daily notes, templates, saved searches, bases, canvases and reminders', async () => {
  const search = await api(srv.base, 'GET', '/api/negar/search?q=' + encodeURIComponent('آزمایشی'));
  assert.equal(search.status, 200);
  assert.ok(search.data.notes.some((n) => n.id === noteId));

  const daily = await api(srv.base, 'POST', '/api/negar/daily/2026-12-18');
  assert.equal(daily.status, 201);
  assert.ok(daily.data.note.id);
  const dailyRange = await api(srv.base, 'GET', '/api/negar/daily?from=2026-12-18&to=2026-12-18');
  assert.equal(dailyRange.status, 200);
  assert.ok(Array.isArray(dailyRange.data.entries));

  const template = await api(srv.base, 'POST', '/api/negar/templates', {
    name: 'قالب جلسه',
    contentJson: DOC,
    contentHtml: '<p>متن آزمایشی یادداشت</p>',
  });
  assert.equal(template.status, 201);

  const savedSearch = await api(srv.base, 'POST', '/api/negar/saved-searches', {
    name: 'جست‌وجوی آزمایشی',
    params: { q: 'آزمایشی' },
  });
  assert.equal(savedSearch.status, 201);

  const base = await api(srv.base, 'POST', '/api/negar/bases', { name: 'پایهٔ آزمایشی' });
  assert.equal(base.status, 201);
  const query = await api(srv.base, 'POST', `/api/negar/bases/${base.data.base.id}/query`, {});
  assert.equal(query.status, 200);
  assert.ok(Array.isArray(query.data.rows));

  const canvas = await api(srv.base, 'POST', '/api/negar/canvases', { title: 'بوم آزمایشی' });
  assert.equal(canvas.status, 201);

  const reminders = await api(srv.base, 'GET', '/api/negar/reminders');
  assert.equal(reminders.status, 200);
  assert.ok(Array.isArray(reminders.data.reminders));
});

test('attachments upload, download and inline image cover URL', async () => {
  const form = new FormData();
  form.append('file', new File([Buffer.from('hello notes')], 'hello.txt', { type: 'text/plain' }));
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
  const payload = await response.json();
  const attachment = payload.attachment;
  assert.equal(attachment.fileName, 'hello.txt');
  assert.ok(attachment.url.startsWith('/api/negar/attachments/'));

  const content = await fetch(`${srv.base}${attachment.url}`, {
    headers: { cookie: srv.session.cookie },
  });
  assert.equal(content.status, 200);
  assert.equal(await content.text(), 'hello notes');

  const meta = await api(srv.base, 'PATCH', `/api/negar/notes/${noteId}/meta`, { coverUrl: attachment.url });
  assert.equal(meta.status, 200);
});

test('exports produce valid Markdown, PDF and Word files', async () => {
  const md = await fetch(`${srv.base}/api/negar/notes/${noteId}/export?format=md`, {
    headers: { cookie: srv.session.cookie },
  });
  assert.equal(md.status, 200);
  const text = await md.text();
  assert.match(text, /متن آزمایشی یادداشت/);

  const pdf = await fetch(`${srv.base}/api/negar/notes/${noteId}/export?format=pdf`, {
    headers: { cookie: srv.session.cookie },
  });
  assert.equal(pdf.status, 200);
  const pdfBytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(pdfBytes.subarray(0, 4).toString(), '%PDF');

  const docx = await fetch(`${srv.base}/api/negar/notes/${noteId}/export?format=docx`, {
    headers: { cookie: srv.session.cookie },
  });
  assert.equal(docx.status, 200);
  const docxBytes = Buffer.from(await docx.arrayBuffer());
  assert.equal(docxBytes.subarray(0, 2).toString(), 'PK');
});

test('settings, bulk actions, trash restore and backup restore', async () => {
  const settings = await api(srv.base, 'PUT', '/api/negar/settings', { calendar: 'gregorian', fontSize: 17 });
  assert.equal(settings.status, 200);
  assert.equal(settings.data.calendar, 'gregorian');

  const bulk = await api(srv.base, 'POST', '/api/negar/bulk', {
    noteIds: [noteId],
    action: { type: 'favorite', value: true },
  });
  assert.equal(bulk.status, 200);

  const backup = await api(srv.base, 'GET', '/api/negar/backup');
  assert.equal(backup.status, 200);
  assert.equal(backup.data.format, 'negar-backup-v1');
  assert.ok(backup.data.notes.length >= 2);

  const del = await api(srv.base, 'DELETE', `/api/negar/notes/${noteId}`);
  assert.equal(del.status, 200);
  const trash = await api(srv.base, 'GET', '/api/negar/trash');
  assert.equal(trash.status, 200);
  const item = trash.data.items.find((entry) => entry.itemId === noteId);
  assert.ok(item);

  const restored = await api(srv.base, 'POST', `/api/negar/trash/${item.id}`);
  assert.equal(restored.status, 200);

  const restoredBackup = await api(srv.base, 'POST', '/api/negar/backup/restore', {
    mode: 'merge',
    backup: backup.data,
  });
  assert.equal(restoredBackup.status, 200, JSON.stringify(restoredBackup.data));
});

test('viewer role can read notes but cannot modify them', async () => {
  const users = await api(srv.base, 'GET', '/api/auth/users');
  assert.equal(users.status, 200);
  const created = await api(srv.base, 'POST', '/api/auth/users', {
    username: 'notes-viewer',
    password: 'Viewer-pass-123456',
    role: 'viewer',
    displayName: 'Notes Viewer',
  });
  assert.equal(created.status, 201);
  const viewerSession = await login(srv.base, 'notes-viewer', 'Viewer-pass-123456');
  assert.ok(viewerSession.user.permissions.includes('notes:read'));
  assert.ok(!viewerSession.user.permissions.includes('notes:write'));
  const read = await api(srv.base, 'GET', '/api/negar/bootstrap');
  assert.equal(read.status, 200);
  const write = await api(srv.base, 'POST', '/api/negar/notes', { title: 'ممنوع' });
  assert.equal(write.status, 403);
  // Restore admin session for later requests.
  await login(srv.base);
});

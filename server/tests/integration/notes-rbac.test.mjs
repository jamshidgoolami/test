/**
 * Negar RBAC & per-user workspace isolation on a real NetWatch server.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir, startServer, login, sessionFor } from '../helpers.mjs';

const dir = useTempDataDir('notes-rbac');
let srv;
let adminNoteId;
let adminWorkspaceId;
const sessions = {};

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'محرمانه مدیر' }] }] };

async function req(session, method, url, body) {
  const res = await fetch(srv.base + url, {
    method,
    headers: {
      cookie: session.cookie,
      'x-csrf-token': session.csrf,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(method === 'GET' || method === 'HEAD' ? {} : { origin: srv.base }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-json */
  }
  return { status: res.status, data };
}

before(async () => {
  srv = await startServer({ dataDir: dir, engine: false });
  sessions.admin = sessionFor(srv.base);
});

after(async () => {
  await srv?.stop();
  cleanupDir(dir);
});

test('admin creates a note in their own workspace', async () => {
  const boot = await req(sessions.admin, 'GET', '/api/negar/bootstrap');
  assert.equal(boot.status, 200);
  assert.deepEqual(boot.data.permissions, { read: true, write: true });
  adminWorkspaceId = boot.data.workspace.id;
  const created = await req(sessions.admin, 'POST', '/api/negar/notes', { title: 'یادداشت مدیر' });
  assert.equal(created.status, 201);
  adminNoteId = created.data.note.id;
  const saved = await req(sessions.admin, 'PATCH', `/api/negar/notes/${adminNoteId}`, {
    title: 'یادداشت مدیر',
    contentJson: DOC,
    contentHtml: '<p>محرمانه مدیر</p>',
    baseVersion: 1,
    saveType: 'manual',
  });
  assert.equal(saved.status, 200);
});

test('a second user gets a separate workspace and cannot read or modify the admin note', async () => {
  const created = await req(sessions.admin, 'POST', '/api/auth/users', {
    username: 'second-operator',
    password: 'Operator-pass-123456',
    role: 'operator',
    displayName: 'Second Operator',
  });
  assert.equal(created.status, 201);
  sessions.operator = await login(srv.base, 'second-operator', 'Operator-pass-123456');

  const boot = await req(sessions.operator, 'GET', '/api/negar/bootstrap');
  assert.equal(boot.status, 200);
  assert.notEqual(boot.data.workspace.id, adminWorkspaceId);
  assert.deepEqual(boot.data.notes, []);
  assert.deepEqual(boot.data.permissions, { read: true, write: true });

  const read = await req(sessions.operator, 'GET', `/api/negar/notes/${adminNoteId}`);
  assert.ok([403, 404].includes(read.status), `unexpected status ${read.status}`);
  const patch = await req(sessions.operator, 'PATCH', `/api/negar/notes/${adminNoteId}`, {
    title: 'دستکاری',
    contentJson: DOC,
    contentHtml: '<p>دستکاری</p>',
    baseVersion: 1,
  });
  assert.ok([403, 404].includes(patch.status));
  const del = await req(sessions.operator, 'DELETE', `/api/negar/notes/${adminNoteId}`);
  assert.ok([403, 404].includes(del.status));
  const search = await req(sessions.operator, 'GET', `/api/negar/search?q=${encodeURIComponent('مدیر')}`);
  assert.equal(search.status, 200);
  assert.ok(!search.data.notes.some((n) => n.id === adminNoteId));
  const backup = await req(sessions.operator, 'GET', '/api/negar/backup');
  assert.equal(backup.status, 200);
  assert.ok(!backup.data.notes.some((n) => n.id === adminNoteId));

  // Operator can create in their own workspace; admin must not see it.
  const own = await req(sessions.operator, 'POST', '/api/negar/notes', { title: 'یادداشت اپراتور' });
  assert.equal(own.status, 201);
  const adminRead = await req(sessions.admin, 'GET', `/api/negar/notes/${own.data.note.id}`);
  assert.ok([403, 404].includes(adminRead.status));
  const adminBoot = await req(sessions.admin, 'GET', '/api/negar/bootstrap');
  assert.ok(!adminBoot.data.notes.some((n) => n.id === own.data.note.id));
});

test('viewer can read only its workspace and every write/export/restore path returns 403 with standard shape', async () => {
  const created = await req(sessions.admin, 'POST', '/api/auth/users', {
    username: 'notes-viewer-rbac',
    password: 'Viewer-pass-123456',
    role: 'viewer',
    displayName: 'RBAC Viewer',
  });
  assert.equal(created.status, 201);
  sessions.viewer = await login(srv.base, 'notes-viewer-rbac', 'Viewer-pass-123456');

  const boot = await req(sessions.viewer, 'GET', '/api/negar/bootstrap');
  assert.equal(boot.status, 200);
  assert.deepEqual(boot.data.permissions, { read: true, write: false });
  assert.notEqual(boot.data.workspace.id, adminWorkspaceId);
  assert.deepEqual(boot.data.notes, []);

  const read = await req(sessions.viewer, 'GET', `/api/negar/notes/${adminNoteId}`);
  assert.ok([403, 404].includes(read.status));

  const writes = [
    ['POST', '/api/negar/notes', { title: 'ممنوع' }],
    ['PATCH', `/api/negar/notes/${adminNoteId}`, { title: 'ممنوع', contentJson: DOC, contentHtml: '<p>x</p>', baseVersion: 1 }],
    ['DELETE', `/api/negar/notes/${adminNoteId}`],
    ['POST', '/api/negar/folders', { name: 'ممنوع', parentId: null }],
    ['GET', '/api/negar/backup'],
    ['POST', '/api/negar/backup/restore', { mode: 'merge', backup: { format: 'negar-backup-v1', workspace: {}, folders: [], notes: [] } }],
  ];
  for (const [method, url, body] of writes) {
    const res = await req(sessions.viewer, method, url, body);
    assert.equal(res.status, 403, `${method} ${url} -> ${res.status} ${JSON.stringify(res.data)}`);
    assert.equal(res.data?.error?.code, 'FORBIDDEN', `${method} ${url} -> ${JSON.stringify(res.data)}`);
    assert.equal(res.data?.error?.message, 'شما اجازهٔ ویرایش یادداشت‌ها را ندارید.');
  }

  const health = await req(sessions.viewer, 'GET', '/api/negar/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  assert.equal(health.data.database, 'up');
  assert.ok(health.data.time);
});

test('restore refuses payloads that target another workspace or user', async () => {
  const adminBackupRes = await req(sessions.admin, 'GET', '/api/negar/backup');
  assert.equal(adminBackupRes.status, 200);

  const operatorOwn = await req(sessions.operator, 'GET', '/api/negar/backup');
  assert.equal(operatorOwn.status, 200);

  // Payload with admin workspace content but user's own workspace.
  const foreignWorkspace = structuredClone(operatorOwn.data);
  foreignWorkspace.workspace = { ...foreignWorkspace.workspace, id: adminWorkspaceId };
  const res1 = await req(sessions.operator, 'POST', '/api/negar/backup/restore', {
    mode: 'replace',
    backup: foreignWorkspace,
  });
  assert.equal(res1.status, 403, JSON.stringify(res1.data));
  assert.equal(res1.data?.error?.code, 'FORBIDDEN');

  // Payload that claims another owner/user id.
  const foreignOwner = structuredClone(operatorOwn.data);
  foreignOwner.workspace = { ...foreignOwner.workspace, ownerId: '00000000-0000-4000-8000-000000000001' };
  const res2 = await req(sessions.operator, 'POST', '/api/negar/backup/restore', {
    mode: 'replace',
    backup: foreignOwner,
  });
  assert.equal(res2.status, 403, JSON.stringify(res2.data));
  assert.equal(res2.data?.error?.code, 'FORBIDDEN');

  // Admin workspace data is untouched.
  const adminBoot = await req(sessions.admin, 'GET', '/api/negar/bootstrap');
  assert.ok(adminBoot.data.notes.some((n) => n.id === adminNoteId));
});

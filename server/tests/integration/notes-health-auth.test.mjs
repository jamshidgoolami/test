/**
 * Section 3: notes route handlers must not depend on next/server, and
 * health/auth endpoints return standard statuses and shapes.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir, startServer, api, sessionFor } from '../helpers.mjs';

const dir = useTempDataDir('notes-health-auth');
let srv;

before(async () => {
  srv = await startServer({ dataDir: dir, engine: false });
});

after(async () => {
  await srv?.stop();
  cleanupDir(dir);
});

test('GET /api/negar/health returns 200 with notes database status', async () => {
  const res = await api(srv.base, 'GET', '/api/negar/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.database, 'up');
  assert.ok(!Number.isNaN(Date.parse(res.data.time)));
});

test('embedded notes login/logout are disabled with a standard 404 error', async () => {
  for (const url of ['/api/negar/auth/login', '/api/negar/auth/logout']) {
    const res = await api(srv.base, 'POST', url, {});
    assert.equal(res.status, 404, url);
    assert.equal(res.data?.error?.code, 'NOT_FOUND');
    assert.equal(typeof res.data?.error?.message, 'string');
  }
});

test('notes health requires the NetWatch session and follows CSRF/Authorization rules', async () => {
  const res = await api(srv.base, 'GET', '/api/negar/health', undefined, { auth: false });
  assert.equal(res.status, 401);
  for (const url of ['/api/negar/auth/login', '/api/negar/auth/logout']) {
    const cross = await fetch(srv.base + url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://evil.example', cookie: sessionFor(srv.base).cookie, 'x-csrf-token': sessionFor(srv.base).csrf },
      body: '{}',
    });
    assert.equal(cross.status, 403, `${url} cross-origin must be rejected`);
  }
});

test('no next/server import remains in server-side notes route handlers', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.resolve('server/notes/src/app/api');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) files.push(full);
    }
  };
  walk(root);
  assert.ok(files.length > 0);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/from\s+['"]next\//.test(text), `${file} must not import next/*`);
  }
  const logs = srv.logs();
  assert.ok(!/Cannot find package 'next'/.test(logs));
});

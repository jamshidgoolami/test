/**
 * آزمون یکپارچهٔ ویزارد وب محلی:
 *   • فایل‌های ثابت و هدرهای امنیتی، رد Host غیرمجاز و نبود توکن
 *   • نصب کامل از API + جریان زندهٔ SSE + جلوگیری از اجرای هم‌زمان دو کار
 *   • دانلود ca.crt، تشخیص نصب، بروزرسانی، بازنشانی رمز مدیر و بستن ویزارد
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { startWizardServer } from '../../../installer/wizard/server.mjs';
import { createPlatform } from '../../../installer/core/platform.mjs';
import { requestGracefulStop } from '../../../installer/core/process.mjs';
import { freePort } from '../helpers.mjs';
import { cleanupDir, makeFixtureBundle, tempDir, TEST_INSTALL_ADMIN } from '../installer-fixture.mjs';

async function readSse(url, token) {
  const res = await fetch(url, { headers: { 'X-Setup-Token': token } });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let end = null;
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (!frame.trim() || frame.startsWith(':')) continue;
      let event = 'message';
      const data = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trim());
      }
      const parsed = JSON.parse(data.join('\n') || 'null');
      if (event === 'end') end = parsed;
      else events.push(parsed);
    }
  }
  return { events, end };
}

test('wizard serves its UI, protects the API and runs install/update/reset jobs', async () => {
  const root = tempDir('wizard');
  const bundles = path.join(root, 'bundles');
  fs.mkdirSync(bundles);
  const b1 = makeFixtureBundle(bundles, { version: '1.0.0', withTls: true });
  const b2 = makeFixtureBundle(bundles, { version: '2.0.0', withTls: true });
  const metaDir = path.join(root, 'meta');
  const installDir = path.join(root, 'install');
  const dataDir = path.join(root, 'data');
  const tlsDir = path.join(root, 'certs');
  const port = await freePort();
  const platform = createPlatform();
  let wizard = await startWizardServer({
    bundleDir: b1,
    platform,
    metaDir,
    runtimeExe: process.execPath,
    copyRuntime: false,
  });
  const base = () => `http://127.0.0.1:${wizard.port}`;
  const call = async (pathname, { method = 'GET', body = undefined, token = wizard.token } = {}) => {
    const headers = {};
    if (token !== null) headers['X-Setup-Token'] = token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base()}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data, headers: res.headers };
  };
  const waitJob = async (jobId) => {
    for (let i = 0; i < 200; i++) {
      const r = await call(`/api/jobs/${jobId}`);
      if (r.data.job.status !== 'running') return r.data.job;
      await new Promise((res) => setTimeout(res, 150));
    }
    throw new Error('job did not finish');
  };

  try {
    // --- UI و امنیت ---
    const html = await fetch(`${base()}/`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.match(await html.text(), /NetWatch Setup/);
    const js = await fetch(`${base()}/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') || '', /javascript/);
    assert.equal((await call('/api/state', { token: null })).status, 401);
    assert.equal((await call('/api/state', { token: 'wrong' })).status, 401);

    // Host header غیرمجاز رد می‌شود
    const badHostStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: wizard.port, path: '/api/state', headers: { Host: 'evil.example', 'X-Setup-Token': wizard.token } },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(badHostStatus, 403);

    const state = await call('/api/state');
    assert.equal(state.status, 200);
    assert.equal(state.data.version, '1.0.0');
    assert.equal(typeof state.data.system.defaults.host, 'string');
    assert.equal(state.data.system.defaults.host, '127.0.0.1');

    // --- بررسی پورت و مسیر ---
    const paths = await call('/api/check-paths', { method: 'POST', body: { installDir, dataDir, tlsDir } });
    assert.equal(paths.data.installDirEmpty, true);
    const portCheck = await call('/api/check-port', { method: 'POST', body: { host: '127.0.0.1', port } });
    assert.equal(portCheck.data.result.ok, true);

    // --- نصب از طریق API + SSE ---
    const params = {
      installDir,
      dataDir,
      tlsDir,
      host: '127.0.0.1',
      port,
      httpPort: 0,
      adminCidrs: '',
      seedDemo: false,
      useTls: true,
      tlsNames: ['wizard.test'],
      firewall: false,
      trustCa: false,
      admin: { ...TEST_INSTALL_ADMIN },
    };
    const started = await call('/api/jobs', { method: 'POST', body: { type: 'install', params } });
    assert.equal(started.status, 202, JSON.stringify(started.data));
    const jobId = started.data.jobId;
    // اجرای هم‌زمان کار دوم رد می‌شود
    const concurrent = await call('/api/jobs', { method: 'POST', body: { type: 'update', params: { installDir } } });
    assert.equal(concurrent.status, 409);

    const sse = await readSse(`${base()}/api/jobs/${jobId}/stream`, wizard.token);
    assert.ok(sse.events.length > 0, 'SSE must stream progress events');
    assert.ok(sse.events.some((e) => e.type === 'step'));
    assert.equal(sse.end?.status, 'done', JSON.stringify(sse.end));
    const jobSnap = await waitJob(jobId);
    assert.equal(jobSnap.status, 'done');
    assert.equal(jobSnap.result.ok, true);
    assert.match(jobSnap.result.urls.localUrl, new RegExp(`^https://127\\.0\\.0\\.1:${port}$`));
    assert.equal(JSON.stringify(jobSnap).includes(TEST_INSTALL_ADMIN.password), false, 'job snapshot/logs must not contain the password');
    const setupLogs = fs.readdirSync(path.join(metaDir, 'logs')).filter((f) => f.startsWith('setup-install'));
    assert.ok(setupLogs.length >= 1);
    assert.equal(fs.readFileSync(path.join(metaDir, 'logs', setupLogs[0]), 'utf8').includes(TEST_INSTALL_ADMIN.password), false);

    // دانلود CA
    const caRes = await fetch(`${base()}/api/ca?installDir=${encodeURIComponent(installDir)}`, {
      headers: { 'X-Setup-Token': wizard.token },
    });
    assert.equal(caRes.status, 200);
    assert.match(caRes.headers.get('content-disposition') || '', /netwatch-ca\.crt/);
    assert.match(await caRes.text(), /-----BEGIN CERTIFICATE-----/);

    // state اکنون نصب را نشان می‌دهد
    const state2 = await call('/api/state');
    assert.ok(state2.data.system.installs.some((i) => i.installDir === installDir && i.version === '1.0.0'));

    await wizard.close();

    // --- بروزرسانی با بستهٔ جدید ---
    wizard = await startWizardServer({ bundleDir: b2, platform, metaDir, runtimeExe: process.execPath, copyRuntime: false });
    const upStart = await call('/api/jobs', { method: 'POST', body: { type: 'update', params: { installDir } } });
    assert.equal(upStart.status, 202);
    const upJob = await waitJob(upStart.data.jobId);
    assert.equal(upJob.status, 'done', JSON.stringify(upJob.error));
    assert.equal(upJob.result.fromVersion, '1.0.0');
    assert.equal(upJob.result.toVersion, '2.0.0');

    // --- بازنشانی رمز مدیر از ویزارد ---
    const newPass = 'Reset-Via-Wizard-2026!';
    const resetStart = await call('/api/jobs', {
      method: 'POST',
      body: { type: 'reset-admin', params: { installDir, username: 'admin', password: newPass } },
    });
    assert.equal(resetStart.status, 202, JSON.stringify(resetStart.data));
    const resetJob = await waitJob(resetStart.data.jobId);
    assert.equal(resetJob.status, 'done', JSON.stringify(resetJob.error));
    assert.equal(resetJob.result.user.username, 'admin');
    const users = JSON.parse(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
    assert.equal(users.length, 1);
    assert.equal(JSON.stringify(users).includes(newPass), false);
    assert.equal(JSON.stringify(resetJob).includes(newPass), false, 'password must not appear in job result/events');

    // حذف بدون تأیید از API رد می‌شود
    const badUninstall = await call('/api/jobs', { method: 'POST', body: { type: 'uninstall', params: { installDir } } });
    assert.equal(badUninstall.status, 400);

    // بستن ویزارد
    const shutdown = await call('/api/shutdown', { method: 'POST' });
    assert.equal(shutdown.status, 200);
    await new Promise((r) => setTimeout(r, 100));
  } finally {
    await wizard.close().catch(() => {});
    await requestGracefulStop({ dataDir, timeoutMs: 8000 }).catch(() => {});
    cleanupDir(root);
  }
});

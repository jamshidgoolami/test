/**
 * آزمون یکپارچهٔ API سوییچ‌ها روی سرور واقعی.
 * Poller عمداً خاموش است تا هیچ درخواست SNMP واقعی در تست ارسال نشود.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir, startServer, api, login } from '../helpers.mjs';

const dir = useTempDataDir('switch-api');
let srv;
let createdId = null;

const SWITCH_INPUT = {
  name: 'API-SW-1',
  host: '10.20.30.40',
  family: 'catalyst9200',
  model: 'C9200-24P',
  location: 'آزمون API',
  role: 'دسترسی',
  mgmtVlan: 99,
  pollIntervalSec: 60,
  timeoutMs: 500,
  retries: 0,
  snmpUser: 'netwatch-ro',
  authProto: 'sha256',
  privProto: 'aes256',
  authKey: 'auth-passphrase-xyz',
  privKey: 'priv-passphrase-xyz',
};

before(async () => {
  srv = await startServer({
    dataDir: dir,
    engine: false,
    env: { NETWATCH_SWITCH_POLL: '0' },
  });
});

after(async () => {
  await srv.stop();
  cleanupDir(dir);
});

test('switches API requires authentication', async () => {
  const res = await api(srv.base, 'GET', '/api/switches', undefined, { auth: false });
  assert.equal(res.status, 401);
});

test('create switch: 201، بدون افشای کلید و با شمارش صفر', async () => {
  const res = await api(srv.base, 'POST', '/api/switches', SWITCH_INPUT);
  assert.equal(res.status, 201);
  assert.equal(res.data.name, 'API-SW-1');
  assert.equal(res.data.counts.total, 0);
  assert.equal(res.data.source, 'snmp');
  const raw = JSON.stringify(res.data);
  assert.ok(!raw.includes(SWITCH_INPUT.authKey));
  assert.ok(!raw.includes(SWITCH_INPUT.privKey));
  assert.ok(!('authKey' in res.data));
  createdId = res.data.id;

  const prefs = await api(srv.base, 'GET', '/api/switches/models');
  assert.equal(prefs.status, 200);
  assert.ok(prefs.data.families.length >= 2);
});

test('create switch: اعتبارنامهٔ ناقص و آدرس تکراری', async () => {
  const missing = await api(srv.base, 'POST', '/api/switches', { ...SWITCH_INPUT, host: '10.20.30.41', authKey: '' });
  assert.equal(missing.status, 400);
  assert.match(missing.data.error, /کلید احراز/);

  const dup = await api(srv.base, 'POST', '/api/switches', SWITCH_INPUT);
  assert.equal(dup.status, 409);
});

test('list: فیلتر جست‌وجو/خانواده و spark هر سوییچ', async () => {
  const all = await api(srv.base, 'GET', '/api/switches');
  assert.equal(all.status, 200);
  assert.equal(all.data.items.length, 1);
  assert.ok(Array.isArray(all.data.items[0].spark.rx));

  const none = await api(srv.base, 'GET', '/api/switches?q=not-here');
  assert.equal(none.data.items.length, 0);
  const byFamily = await api(srv.base, 'GET', '/api/switches?family=cbs350');
  assert.equal(byFamily.data.items.length, 0);
  const byFamilyHit = await api(srv.base, 'GET', '/api/switches?family=catalyst9200');
  assert.equal(byFamilyHit.data.items.length, 1);
});

test('detail: ساختار قرارداد UI و سری خالی', async () => {
  const detail = await api(srv.base, 'GET', `/api/switches/${createdId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.id, createdId);
  assert.deepEqual(detail.data.ports, []);
  assert.deepEqual(detail.data.macs, []);
  assert.deepEqual(detail.data.events, []);
  assert.equal(detail.data.system.snmpProfile, 'authPriv');
  assert.equal(detail.data.system.snmpAuth, 'SHA256');

  const series = await api(srv.base, 'GET', `/api/switches/${createdId}/series?range=1h`);
  assert.equal(series.status, 200);
  assert.equal(series.data.bucketMs, 60_000);
  assert.deepEqual(series.data.series, {});

  const missing = await api(srv.base, 'GET', '/api/switches/99999');
  assert.equal(missing.status, 404);
});

test('patch: تغییر نام و آدرس تکراری رد می‌شود', async () => {
  const ok = await api(srv.base, 'PATCH', `/api/switches/${createdId}`, { name: 'API-SW-1-renamed' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.name, 'API-SW-1-renamed');

  const bad = await api(srv.base, 'PATCH', `/api/switches/${createdId}`, { host: 'bad host!' });
  assert.equal(bad.status, 400);
});

test('viewer: خواندن مجاز، نوشتن ممنوع', async () => {
  const user = await api(srv.base, 'POST', '/api/auth/users', {
    username: 'switch-viewer',
    password: 'viewer-password-123',
    role: 'viewer',
  });
  assert.equal(user.status, 201);

  await login(srv.base, 'switch-viewer', 'viewer-password-123');
  const read = await api(srv.base, 'GET', '/api/switches');
  assert.equal(read.status, 200);
  const write = await api(srv.base, 'POST', '/api/switches', { ...SWITCH_INPUT, host: '10.20.30.99' });
  assert.equal(write.status, 403);

  // بازگشت به نشست مدیر برای ادامهٔ تست‌ها
  await login(srv.base);
});

test('delete: 204 و سپس 404', async () => {
  const res = await api(srv.base, 'DELETE', `/api/switches/${createdId}`);
  assert.equal(res.status, 204);
  const after = await api(srv.base, 'GET', `/api/switches/${createdId}`);
  assert.equal(after.status, 404);
});

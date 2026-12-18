/**
 * تصاویر کتابخانهٔ مستندات (`GET /api/docs/assets/:name`).
 *
 * این مسیر برای این اضافه شد که `![](assets/x.png)` داخل مستندات در
 * کتابخانهٔ درون‌برنامه‌ای کار کند؛ `express.static` فقط `dist` را سرو
 * می‌کند و بدون آن، تصاویر ۴۰۴ می‌شدند. مهم‌ترین بخش آزمون، ردِ تلاش‌های
 * عبور از مسیر است.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir, startServer, api } from '../helpers.mjs';

const dir = useTempDataDir('docs-assets');
let srv;

before(async () => {
  srv = await startServer({ dataDir: dir, engine: false });
});

after(async () => {
  await srv.stop();
  cleanupDir(dir);
});

function raw(path) {
  return fetch(srv.base + path, { headers: { cookie: srv.session.cookie }, redirect: 'manual' });
}

test('تصویر موجود مستندات با نوع درست برگردانده می‌شود', async () => {
  const res = await raw('/api/docs/assets/switch-list-light.png');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^image\/png/);
  assert.match(res.headers.get('cache-control') || '', /private/);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.ok(bytes.length > 1000, 'تصویر نباید خالی باشد');
  // امضای PNG
  assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('تصویر ناموجود ۴۰۴ می‌دهد، نه ۵۰۰', async () => {
  const res = await raw('/api/docs/assets/does-not-exist.png');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type') || '', /application\/json/);
});

test('پسوند غیرمجاز رد می‌شود حتی اگر فایل وجود داشته باشد', async () => {
  // `server/app.js` واقعاً وجود دارد؛ ولی این مسیر نباید هیچ فایل غیرتصویری بدهد.
  for (const name of ['app.js', 'db.js', 'README.md', 'switch-list-light.png.js']) {
    const res = await raw(`/api/docs/assets/${name}`);
    assert.equal(res.status, 404, `${name} نباید سرو شود`);
  }
});

test('عبور از مسیر با ../ و کدگذاری‌شده رد می‌شود', async () => {
  const attempts = [
    '/api/docs/assets/../db.js',
    '/api/docs/assets/%2e%2e%2fdb.js',
    '/api/docs/assets/%2e%2e%2f%2e%2e%2f.env',
    '/api/docs/assets/..%2f..%2fpackage.json',
    '/api/docs/assets/....//app.js',
    '/api/docs/assets/%00switch-list-light.png',
  ];
  for (const path of attempts) {
    const res = await raw(path);
    assert.ok(res.status >= 400 && res.status < 500, `${path} → ${res.status} باید ۴xx باشد`);
    const body = await res.text();
    assert.ok(!body.includes('express'), `${path} نباید محتوای فایل سرور را برگرداند`);
  }
});

test('تصاویر مستندات بدون نشست در دسترس نیستند', async () => {
  const res = await api(srv.base, 'GET', '/api/docs/assets/switch-list-light.png', undefined, { auth: false });
  // پاسخ ۴۰۱ بدنهٔ JSON دارد، پس `api` آن را پارس می‌کند.
  assert.equal(res.status, 401);
});

test('همهٔ تصاویر ارجاع‌شده در مستندات واقعاً سرو می‌شوند', async () => {
  const library = await api(srv.base, 'GET', '/api/docs');
  assert.equal(library.status, 200);
  const doc = library.data.docs.find((item) => item.id === 'fa/switch-monitoring.md');
  assert.ok(doc, 'سند پایش سوییچ باید در کتابخانه باشد');

  const names = [...doc.content.matchAll(/!\[[^\]]*\]\(assets\/([^)]+)\)/g)].map((match) => match[1]);
  assert.ok(names.length >= 4, 'سند باید چند تصویر داشته باشد');
  for (const name of new Set(names)) {
    const res = await raw(`/api/docs/assets/${encodeURIComponent(name)}`);
    assert.equal(res.status, 200, `assets/${name} باید وجود داشته باشد`);
  }
});

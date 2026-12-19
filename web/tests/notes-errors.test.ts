import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, apiFetch, errorMessage } from '../src/features/notes/lib/api-client.ts';

const realFetch = globalThis.fetch;

test('notes API 403 with standard or plain error maps to the Persian permission message', async () => {
  for (const body of [
    JSON.stringify({ error: { code: 'FORBIDDEN', message: 'شما اجازهٔ ویرایش یادداشت‌ها را ندارید.' } }),
    JSON.stringify({ error: 'شما مجوز انجام این عملیات را ندارید.' }),
    'forbidden',
  ]) {
    globalThis.fetch = (async () =>
      new Response(body, { status: 403, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    try {
      await assert.rejects(
        () => apiFetch('/api/negar/notes', { method: 'POST', body: { title: 'x' } }),
        (error: unknown) => {
          assert.ok(error instanceof ApiError);
          assert.equal(error.status, 403);
          assert.equal(error.code, 'FORBIDDEN');
          assert.equal(errorMessage(error, 'fa'), 'شما اجازهٔ ویرایش یادداشت‌ها را ندارید.');
          return true;
        },
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  }
});

test('status codes without a JSON error object map to readable localized messages', async () => {
  const cases: Array<[number, string, string]> = [
    [401, 'UNAUTHORIZED', 'برای دسترسی به یادداشت‌ها باید وارد شوید.'],
    [413, 'PAYLOAD_TOO_LARGE', 'حجم درخواست بیش از حد مجاز است.'],
    [409, 'CONFLICT', 'این مورد هم‌زمان تغییر کرده است؛ صفحه را دوباره بارگذاری کنید.'],
    [415, 'UNSUPPORTED_MEDIA_TYPE', 'قالب درخواست پشتیبانی نمی‌شود.'],
  ];
  for (const [status, code, message] of cases) {
    globalThis.fetch = (async () => new Response('', { status })) as typeof fetch;
    try {
      await assert.rejects(
        () => apiFetch('/api/negar/notes'),
        (error: unknown) => {
          assert.ok(error instanceof ApiError);
          assert.equal(error.code, code);
          assert.equal(errorMessage(error, 'fa'), message);
          return true;
        },
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  }
});

import { test, expect, type Page } from '@playwright/test';

/**
 * Notes (Negar) regression tests:
 *   • full NetWatch backup/restore brings back note and attachment shown in UI
 *   • viewer sees no write controls and a forbidden write shows the Persian message
 *   • Permissions-Policy produces no interest-cohort console error
 */
test.describe.configure({ mode: 'serial' });

const ADMIN = { username: 'admin', password: process.env.E2E_ADMIN_PASSWORD || 'E2ePass!2345' };
const RUN = Date.now().toString(36).slice(-6);

async function login(page: Page, creds = ADMIN) {
  await page.goto('/login');
  await page.fill('#username', creds.username);
  await page.fill('#password', creds.password);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard');
}

async function api<T = unknown>(
  page: Page,
  method: string,
  path: string,
  data?: unknown,
): Promise<{ status: number; body: T }> {
  return page.evaluate(
    async ({ method, path, data }) => {
      const match = document.cookie.match(/(?:^|;\s*)nw_csrf=([^;]+)/);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (match) headers['X-CSRF-Token'] = decodeURIComponent(match[1]);
      const res = await fetch(path, {
        method,
        headers,
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      return { status: res.status, body };
    },
    { method, path, data },
  ) as Promise<{ status: number; body: T }>;
}

test('admin note and attachment survive full backup and restore in the UI', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await login(page);
  await page.goto('/notes');
  await expect(page.getByRole('button', { name: 'یادداشت جدید' }).first()).toBeVisible({ timeout: 20_000 });

  const title = `یادداشت مرورگر ${RUN}`;
  const originalText = 'متن اصلی یادداشت مرورگر';
  const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: originalText }] }] };

  const created = await api<{ note: { id: string } }>(page, 'POST', '/api/negar/notes', { title: 'موقت' });
  expect(created.status).toBe(201);
  const noteId = created.body.note.id;
  const saved = await api(page, 'PATCH', `/api/negar/notes/${noteId}`, {
    title,
    contentJson: DOC,
    contentHtml: `<p>${originalText}</p>`,
    baseVersion: 1,
    saveType: 'manual',
  });
  expect(saved.status).toBe(200);

  const attachment = await page.evaluate(async ({ noteId }) => {
    const match = document.cookie.match(/(?:^|;\s*)nw_csrf=([^;]+)/);
    const form = new FormData();
    form.append('file', new File(['محتوای پیوست مرورگر'], 'browser.txt', { type: 'text/plain' }));
    const res = await fetch(`/api/negar/notes/${noteId}/attachments`, {
      method: 'POST',
      headers: match ? { 'X-CSRF-Token': decodeURIComponent(match[1]) } : {},
      body: form,
    });
    return { status: res.status, body: await res.json() };
  }, { noteId });
  expect(attachment.status).toBe(201);
  const attachmentUrl: string = attachment.body.attachment.url;

  const backup = await api<{ name: string; manifest: { notes?: { db?: unknown; uploads?: unknown[] } } }>(
    page,
    'POST',
    '/api/system/backups',
    { includeMbtiles: false, keep: 20 },
  );
  expect(backup.status).toBe(201);
  expect(backup.body.manifest.notes?.db).toBeTruthy();

  const changed = await api(page, 'PATCH', `/api/negar/notes/${noteId}`, {
    title: 'عنوان تغییرکرده مرورگر',
    contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'متن تغییرکرده' }] }] },
    contentHtml: '<p>متن تغییرکرده</p>',
    baseVersion: 2,
    saveType: 'manual',
  });
  expect(changed.status).toBe(200);

  const restore = await api(page, 'POST', '/api/system/backups/restore', { name: backup.body.name });
  expect(restore.status).toBe(200);

  await page.reload();
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });
  const attachmentText = await page.evaluate(async (url) => {
    const res = await fetch(url);
    return { status: res.status, text: await res.text() };
  }, attachmentUrl);
  expect(attachmentText.status).toBe(200);
  expect(attachmentText.text).toBe('محتوای پیوست مرورگر');
  expect(consoleErrors.some((line) => line.includes('interest-cohort'))).toBe(false);
  expect(consoleErrors.some((line) => line.includes("Cannot find package 'next'"))).toBe(false);
});

test('viewer sees no write controls and forbidden write shows the Persian permission message', async ({ browser, page }) => {
  await login(page);
  const username = `notes-viewer-${RUN}`;
  const created = await api(page, 'POST', '/api/auth/users', {
    username,
    password: 'ViewerPass!2345',
    role: 'viewer',
    displayName: 'بیننده نگار',
  });
  expect(created.status).toBe(201);

  const consoleErrors: string[] = [];
  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  viewerPage.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  await login(viewerPage, { username, password: 'ViewerPass!2345' });
  await viewerPage.goto('/notes');
  await expect(viewerPage.getByText('به نگار خوش آمدید').first()).toBeVisible({ timeout: 20_000 });

  await expect(viewerPage.getByRole('button', { name: 'یادداشت جدید' })).toHaveCount(0);
  await expect(viewerPage.getByRole('button', { name: 'گروه جدید' })).toHaveCount(0);
  await expect(viewerPage.getByRole('button', { name: 'ساخت اولین یادداشت' })).toHaveCount(0);
  await expect(viewerPage.getByRole('button', { name: 'افزودن گروه' })).toHaveCount(0);

  // Simulate a write request initiated by the notes UI layer and assert that
  // the UI shows the localized 403 message instead of a generic server error.
  await viewerPage.evaluate(async () => {
    const client = await import('/src/features/notes/lib/api-client.ts');
    const toastStore = await import('/src/features/notes/stores/toast-store.ts');
    try {
      await client.apiFetch('/api/negar/notes', { method: 'POST', body: { title: 'ممنوع' } });
    } catch (error) {
      toastStore.toast.error(client.errorMessage(error, 'fa'));
    }
  });
  await expect(viewerPage.getByText('شما اجازهٔ ویرایش یادداشت‌ها را ندارید.')).toBeVisible({ timeout: 10_000 });

  await viewerPage.goto('/dashboard');
  await expect(viewerPage.getByTestId('network-health')).toBeVisible({ timeout: 20_000 });
  expect(consoleErrors.some((line) => line.includes('interest-cohort'))).toBe(false);
  await viewerContext.close();
});

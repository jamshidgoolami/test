#!/usr/bin/env node
/**
 * NetWatch Setup — راه‌انداز ویزارد نصب/بروزرسانی
 * ----------------------------------------------------------------
 *   NetWatchSetup.cmd                       اجرای ویزارد وب محلی
 *   NetWatchSetup.cmd --no-open             بدون بازکردن مرورگر (آدرس چاپ می‌شود)
 *   NetWatchSetup.cmd --unattended file.json  اجرای بدون رابط (رمز از stdin)
 *
 * بستهٔ نصب باید در کنار این پوشه `app/` و `node.exe` داشته باشد؛ هستهٔ
 * نصب‌کننده `installer/` است. ویزارد فقط روی 127.0.0.1 گوش می‌دهد و پس از
 * ۳۰ دقیقه بی‌کاری (در صورت نبود عملیات جاری) خودش بسته می‌شود.
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

if (args.includes('--unattended') || args.includes('--action')) {
  await import('./cli.mjs');
} else {
  const bundleDir = path.resolve(process.env.NETWATCH_BUNDLE_DIR || path.join(HERE, '..'));
  const portArgIdx = args.indexOf('--port');
  const port = portArgIdx >= 0 ? Number(args[portArgIdx + 1]) || 0 : 0;
  const tokenIdx = args.indexOf('--token');
  const token = tokenIdx >= 0 ? args[tokenIdx + 1] : undefined;
  const { startWizardServer } = await import('./wizard/server.mjs');
  let wizard;
  try {
    wizard = await startWizardServer({
      bundleDir,
      port,
      token,
      idleTimeoutMs: 30 * 60 * 1000,
    });
  } catch (e) {
    console.error(`\n  راه‌اندازی ویزارد ناموفق بود: ${e.message}\n`);
    process.exit(1);
  }
  console.log('\n  NetWatch Setup — ویزارد نصب و بروزرسانی');
  console.log(`  آدرس ویزارد: ${wizard.url}\n`);
  console.log('  این صفحه فقط روی همین کامپیوتر در دسترس است. برای بستن، تب مرورگر را ببندید یا Ctrl+C بزنید.\n');

  const openBrowser = (url) => {
    try {
      if (process.platform === 'win32') {
        spawn('cmd.exe', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } else if (process.platform === 'darwin') {
        spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      }
    } catch {
      /* اگر مرورگر باز نشد، آدرس در کنسول چاپ شده است */
    }
  };
  if (!args.includes('--no-open')) openBrowser(wizard.url);

  const shutdown = async () => {
    await wizard.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  // اگر ویزارد خودش بسته شد (بی‌کاری/دکمهٔ بستن) فرآیند هم تمام شود
  wizard.server.on('close', () => process.exit(0));
}

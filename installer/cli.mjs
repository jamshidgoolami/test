#!/usr/bin/env node
/**
 * NetWatch Setup — حالت بدون رابط (Unattended)
 * ----------------------------------------------------------------
 *   NetWatchSetup.cmd --unattended answers.json
 *   NetWatchSetup.cmd --action install --answers answers.json
 *
 * answers.json همان پارامترهای هستهٔ نصب است (بدون رمز). رمز مدیر برای نصب
 * تازه فقط از stdin خوانده می‌شود:
 *
 *   echo '{"password":"..."}' | NetWatchSetup.cmd --unattended answers.json
 *
 * برای settings/بروزرسانی/بازگشت/حذف رمز لازم نیست مگر reset-admin.
 * خروجی رویدادها و نتیجه روی stdout (JSON در پایان) است؛ رمز هرگز چاپ نمی‌شود.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InstallerEngine } from './core/engine.mjs';
import { createPlatform } from './core/platform.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const val = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

const answersFile = val('--unattended') || val('--answers');
if (!answersFile) {
  console.error('استفاده: NetWatchSetup.cmd --unattended <answers.json> [--action install|update|rollback|reconfigure|reset-admin|uninstall]');
  process.exit(2);
}

let answers;
try {
  answers = JSON.parse(fs.readFileSync(path.resolve(answersFile), 'utf8'));
} catch (e) {
  console.error(JSON.stringify({ ok: false, error: `خواندن فایل پاسخ ناموفق بود: ${e.message}` }));
  process.exit(2);
}
const action = val('--action') || answers.action || 'install';
const params = answers.params || answers;
const bundleDir = path.resolve(process.env.NETWATCH_BUNDLE_DIR || path.join(HERE, '..'));

try {
  const engine = new InstallerEngine({
    bundleDir,
    platform: createPlatform({ installerDir: HERE }),
    metaDir: answers.metaDir || undefined,
    runtimeExe: answers.runtimeExe || undefined,
  });
  const onEvent = (ev) => {
    if (ev.type === 'step') {
      process.stdout.write(`[${ev.status}] ${ev.label}${ev.message ? ` - ${ev.message}` : ''}\n`);
    } else if (ev.type === 'log') {
      process.stdout.write(`[${ev.level || 'info'}] ${ev.message}\n`);
    }
  };

  // رمز فقط از stdin (برای جلوگیری از قرار گرفتن در فایل پاسخ/تاریخچهٔ دستور)
  if (action === 'install' && params.admin && !params.admin.password) {
    const stdinText = (await readStdin()).trim();
    let pw = '';
    if (stdinText) {
      try {
        const j = JSON.parse(stdinText);
        pw = typeof j.password === 'string' ? j.password : stdinText.split(/\r?\n/)[0];
      } catch {
        pw = stdinText.split(/\r?\n/)[0];
      }
    }
    params.admin.password = pw;
  }
  if (action === 'reset-admin' && !params.password) {
    const stdinText = (await readStdin()).trim();
    try {
      params.password = JSON.parse(stdinText).password || '';
    } catch {
      params.password = stdinText.split(/\r?\n/)[0];
    }
  }

  let result;
  if (action === 'install') result = await engine.install(params, { onEvent });
  else if (action === 'update') result = await engine.update(params, { onEvent });
  else if (action === 'rollback') result = await engine.rollback({ installDir: params.installDir }, { onEvent });
  else if (action === 'reconfigure') result = await engine.reconfigure({ installDir: params.installDir, changes: params.changes || {} }, { onEvent });
  else if (action === 'reset-admin') {
    result = await engine.resetAdminPassword(
      { installDir: params.installDir, username: params.username || 'admin', password: params.password },
      { onEvent }
    );
  } else if (action === 'uninstall') result = await engine.uninstall(params, { onEvent });
  else throw Object.assign(new Error(`عملیات ناشناخته: ${action}`), { code: 'BAD_ACTION' });

  console.log(JSON.stringify({ ok: true, action, result }));
  process.exit(0);
} catch (e) {
  console.log(JSON.stringify({ ok: false, action, error: { message: e.message, code: e.code || null, detail: e.detail || null, rollback: e.rollback || null } }));
  process.exit(1);
}

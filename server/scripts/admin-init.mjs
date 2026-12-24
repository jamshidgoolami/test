#!/usr/bin/env node
/**
 * NetWatch — ساخت یا بازنشانی حساب مدیر از ابزار محلی نصب‌کننده
 * ----------------------------------------------------------------
 *   echo '{"username":"admin","password":"..."}' | node server/scripts/admin-init.mjs
 *   echo '{"username":"admin","password":"..."}' | node server/scripts/admin-init.mjs --reset admin
 *   node server/scripts/admin-init.mjs --status
 *
 * رمز فقط از stdin خوانده می‌شود، نه از آرگومان دستور یا متغیر محیطی، و در
 * هیچ خروجی/لاگی چاپ نمی‌شود. سیاست رمز و Argon2id همان auth.js برنامه است.
 * خروجی JSON روی stdout و خطاها روی stderr است؛ کد خروج ۰ یعنی موفقیت.
 */
process.env.NETWATCH_LOG_STREAM = 'stderr';

const args = process.argv.slice(2);
const statusOnly = args.includes('--status');
const resetIdx = args.indexOf('--reset');
const isReset = resetIdx >= 0;
const resetUserArg = isReset && args[resetIdx + 1] && !args[resetIdx + 1].startsWith('--') ? args[resetIdx + 1] : '';

function fail(code, status, message) {
  console.error(JSON.stringify({ ok: false, code, error: message }));
  process.exit(status || 1);
}

let input = '';
if (!statusOnly) {
  input = await new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      size += Buffer.byteLength(c);
      if (size > 64 * 1024) {
        reject(Object.assign(new Error('ورودی stdin بیش از حد بزرگ است.'), { status: 400 }));
        process.stdin.destroy();
        return;
      }
      chunks.push(c);
    });
    process.stdin.on('end', () => resolve(chunks.join('')));
    process.stdin.on('error', reject);
  }).catch((e) => fail('BAD_INPUT', 1, e.message));
}

try {
  const auth = await import('../auth.js');
  const { db } = await import('../db.js');
  if (statusOnly) {
    let users = 0;
    try {
      users = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    } catch {
      users = 0;
    }
    console.log(JSON.stringify({ ok: true, action: 'status', setupRequired: auth.initialSetupRequired(), users }));
    db.close();
    process.exit(0);
  }
  let data;
  try {
    data = JSON.parse(input || '{}');
  } catch {
    fail('BAD_INPUT', 1, 'ورودی stdin باید JSON معتبر باشد.');
  }
  if (!data || typeof data !== 'object') fail('BAD_INPUT', 1, 'ورودی باید یک شیء JSON باشد.');
  const password = typeof data.password === 'string' ? data.password : '';
  if (!password) fail('BAD_INPUT', 1, 'رمز عبور الزامی است.');
  if (isReset) {
    const username = resetUserArg || data.username;
    const user = auth.resetAdminPassword({ username, password, displayName: data.displayName });
    console.log(JSON.stringify({ ok: true, action: 'reset', user: { id: user.id, username: user.username, role: user.role } }));
  } else {
    const confirmPassword = typeof data.confirmPassword === 'string' ? data.confirmPassword : password;
    const user = auth.createInitialAdmin({
      username: data.username,
      password,
      confirmPassword,
      displayName: data.displayName || 'مدیر سامانه',
    });
    console.log(
      JSON.stringify({
        ok: true,
        action: 'create',
        user: { id: user.id, username: user.username, role: user.role },
        setupRequired: auth.initialSetupRequired(),
      })
    );
  }
  db.close();
  process.exit(0);
} catch (e) {
  fail(e.code || 'FAILED', e.status && e.status >= 400 && e.status < 500 ? 2 : 1, e.message || 'عملیات ناموفق بود.');
}

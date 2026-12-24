#!/usr/bin/env node
/**
 * NetWatch — ساخت بستهٔ نصب‌کنندهٔ ویندوز x64 (Setup)
 * ----------------------------------------------------------------
 * روی سیستم آنلاین اجرا می‌شود:
 *
 *     npm run offline:setup
 *
 * خروجی:
 *     .offline/netwatch-setup-<version>-win64/        پوشهٔ آمادهٔ بسته
 *     .offline/netwatch-setup-<version>-win64.zip     آرشیو برای انتقال
 *
 * بسته شامل node.exe، برنامهٔ آماده (کد + web/dist + وابستگی‌های Production
 * ویندوز x64) و ویزارد نصب است؛ سیستم مقصد به Node، npm، OpenSSL، Build یا
 * اینترنت نیاز ندارد. manifest.json اندازه و SHA-256 همهٔ فایل‌ها را دارد.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeManifest, verifyManifest } from '../../installer/core/manifest.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NODE_VERSION = process.env.NETWATCH_NODE_VERSION || 'v22.23.5';
const OFFLINE_DIR = path.join(ROOT, '.offline');
const BUNDLE_NAME = `netwatch-setup-${pkg.version}-win64`;
const BUNDLE_DIR = path.join(OFFLINE_DIR, BUNDLE_NAME);
const APP_DIR = path.join(BUNDLE_DIR, 'app');
const ZIP_PATH = path.join(OFFLINE_DIR, `${BUNDLE_NAME}.zip`);
const NODE_CACHE = path.join(OFFLINE_DIR, '.node-cache');
const NPM_CACHE = path.join(OFFLINE_DIR, '.npm-cache');

const IGNORE = [
  /^node_modules(\/|$)/,
  /^data(\/|$)/,
  /^\.git(\/|$)/,
  /^\.offline(\/|$)/,
  /^\.freebuff(\/|$)/,
  /^\.cloud-attachments(\/|$)/,
  /^web\/dist(\/|$)/, // بعد از build کپی می‌شود
  /^server\/tests(\/|$)/,
  /^web\/tests(\/|$)/,
  /^installer(\/|$)/, // جدا در bundle/installer کپی می‌شود
  /^test-results(\/|$)/,
  /^playwright-report(\/|$)/,
  /^artifacts(\/|$)/,
  /^coverage(\/|$)/,
  /^playwright\.config\./,
  /^eslint\.config\./,
  /^\.github(\/|$)/,
  /^\.env(?!\.example$)/,
  /^ui-map.*\.png$/,
  /\.log$/,
  /^\.DS_Store$/,
  /^Thumbs\.db$/,
];

const ignored = (rel) => rel !== '' && IGNORE.some((re) => re.test(rel));
const log = (msg) => console.log(`[setup] ${msg}`);
const fail = (msg) => {
  console.error(`\n[setup] ERROR: ${msg}`);
  process.exit(1);
};

function run(cmd, args, cwd, env = process.env) {
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32', env });
  if (res.error) fail(`could not run ${cmd}: ${res.error.message}`);
  if (res.status !== 0) fail(`${cmd} ${args.join(' ')} failed with code ${res.status}`);
}

function removeDir(target) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (!fs.existsSync(target)) return;
    } catch {
      /* دوباره */
    }
  }
  if (process.platform !== 'win32') spawnSync('rm', ['-rf', target], { stdio: 'inherit' });
  if (fs.existsSync(target)) fail(`could not remove folder: ${target}`);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function dirSize(target) {
  let total = 0;
  const stack = [target];
  while (stack.length) {
    const cur = stack.pop();
    for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
      const p = path.join(cur, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(p);
      else total += fs.statSync(p).size;
    }
  }
  return total;
}

const human = (n) => (n > 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GiB` : `${(n / 1024 ** 2).toFixed(1)} MiB`);

function removeBinDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    if (!e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    if (e.name === '.bin') fs.rmSync(p, { recursive: true, force: true });
    else removeBinDirs(p);
  }
}

function requiredWin64Packages(lockPath) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  return Object.entries(lock.packages || {})
    .filter(([key, v]) => {
      if (!key || v.link || v.dev) return false;
      if (!v.os && !v.cpu && !v.libc) return false;
      const osOk = !v.os || v.os.includes('win32');
      const cpuOk = !v.cpu || v.cpu.includes('x64');
      const libcOk = !v.libc || v.libc.includes('glibc');
      return osOk && cpuOk && libcOk;
    })
    .map(([key]) => key);
}

function verifyWin64(where, required) {
  const missing = required.filter((rel) => !fs.existsSync(path.join(where, rel)));
  if (missing.length) {
    console.error(`[setup] missing Windows x64 packages (${missing.length}):`);
    for (const m of missing) console.error(`  - ${m}`);
    return false;
  }
  log(`all ${required.length} Windows x64 production packages are present.`);
  return true;
}

async function ensureNodeExe() {
  fs.mkdirSync(NODE_CACHE, { recursive: true });
  const zipName = `node-${NODE_VERSION}-win-x64.zip`;
  const zipPath = path.join(NODE_CACHE, zipName);
  const base = `https://nodejs.org/dist/${NODE_VERSION}`;
  let expected = null;
  try {
    const sumsRes = await fetch(`${base}/SHASUMS256.txt`, { signal: AbortSignal.timeout(30000) });
    if (sumsRes.ok) {
      const sums = await sumsRes.text();
      const line = sums.split(/\r?\n/).find((l) => l.trim().endsWith(`  ${zipName}`));
      if (line) expected = line.trim().split(/\s+/)[0];
    }
  } catch {
    log('could not fetch Node.js SHASUMS256.txt; using cached zip with local check only.');
  }
  let valid = fs.existsSync(zipPath) && fs.statSync(zipPath).size > 10 * 1024 * 1024;
  if (valid && expected) {
    valid = sha256(zipPath) === expected;
    if (!valid) log('cached Node zip checksum is wrong; downloading again.');
  }
  if (!valid) {
    log(`downloading Node.js ${NODE_VERSION} for Windows x64…`);
    const res = await fetch(`${base}/${zipName}`, { signal: AbortSignal.timeout(180000) });
    if (!res.ok) fail(`could not download ${zipName} (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(zipPath, buf);
    if (expected && sha256(zipPath) !== expected) fail('downloaded Node.js checksum does not match SHASUMS256.txt.');
  }
  const extractDir = path.join(NODE_CACHE, `extract-${process.pid}`);
  removeDir(extractDir);
  fs.mkdirSync(extractDir, { recursive: true });
  let res = spawnSync('unzip', ['-q', zipPath, '-d', extractDir], { stdio: 'inherit' });
  if (res.error || res.status !== 0) res = spawnSync('tar', ['-xf', zipPath, '-C', extractDir], { stdio: 'inherit' });
  if (res.error || res.status !== 0) fail('could not extract the Node.js zip (unzip/tar failed).');
  const exe = path.join(extractDir, `node-${NODE_VERSION}-win-x64`, 'node.exe');
  if (!fs.existsSync(exe)) fail(`node.exe was not found in the nested Node.js zip (${NODE_VERSION}).`);
  fs.copyFileSync(exe, path.join(BUNDLE_DIR, 'node.exe'));
  removeDir(extractDir);
  log(`Node.js ${NODE_VERSION} (win-x64) added.`);
}

/* ------------------------------------------------------------------ */
/* ۱) بررسی و ساخت پوشهٔ خروجی                                          */
/* ------------------------------------------------------------------ */

log(`version: ${pkg.version} — target: win32/x64 — Node ${NODE_VERSION}`);
fs.mkdirSync(OFFLINE_DIR, { recursive: true });
fs.mkdirSync(NPM_CACHE, { recursive: true });
if (fs.existsSync(BUNDLE_DIR)) removeDir(BUNDLE_DIR);
fs.rmSync(ZIP_PATH, { force: true });
fs.mkdirSync(APP_DIR, { recursive: true });

/* ------------------------------------------------------------------ */
/* ۲) Build رابط و کپی سورس برنامه در app/                              */
/* ------------------------------------------------------------------ */

log('building the web UI…');
run('npm', ['run', 'build'], ROOT, { ...process.env, PORT: '' });

const filter = (src) => {
  const rel = path.relative(ROOT, src).split(path.sep).join('/');
  return !ignored(rel);
};
let copied = 0;
for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (ignored(entry.name)) continue;
  const from = path.join(ROOT, entry.name);
  const to = path.join(APP_DIR, entry.name);
  fs.cpSync(from, to, { recursive: true, filter, dereference: false });
  copied += 1;
}
if (!fs.existsSync(path.join(ROOT, 'web', 'dist', 'index.html'))) fail('web build is missing web/dist/index.html');
fs.cpSync(path.join(ROOT, 'web', 'dist'), path.join(APP_DIR, 'web', 'dist'), { recursive: true });
log(`${copied} source items copied into app/; web/dist included.`);

/* ------------------------------------------------------------------ */
/* ۳) وابستگی‌های Production ویندوز x64 + آزمون نصب آفلاین              */
/* ------------------------------------------------------------------ */

const required = requiredWin64Packages(path.join(ROOT, 'package-lock.json'));
if (!required.length) fail('no platform-restricted packages found in package-lock.json');
log('resolving production dependencies for Windows x64 (npm ci --omit=dev --os=win32 --cpu=x64)…');
run('npm', ['ci', '--omit=dev', '--os=win32', '--cpu=x64', '--no-audit', '--no-fund', '--cache', NPM_CACHE], APP_DIR);
if (!verifyWin64(APP_DIR, required)) fail('the production Windows x64 dependency set is incomplete.');

log('verifying a fully offline reinstall from the local npm cache…');
removeDir(path.join(APP_DIR, 'node_modules'));
run(
  'npm',
  ['ci', '--omit=dev', '--offline', '--os=win32', '--cpu=x64', '--no-audit', '--no-fund', '--cache', NPM_CACHE],
  APP_DIR
);
if (!verifyWin64(APP_DIR, required)) fail('the local npm cache is incomplete for an offline Windows install.');

removeBinDirs(path.join(APP_DIR, 'node_modules'));
// فایل‌های موقتی/حساس نباید داخل بسته باشند
for (const bad of ['.env', 'data', 'netwatch.config.json', 'server/tests', 'installer']) {
  if (fs.existsSync(path.join(APP_DIR, bad))) fail(`unexpected path inside app/: ${bad}`);
}
// package-lock در بسته می‌ماند؛ فایل‌های build/dev لازم نیستند
log('production dependencies installed and verified.');

/* ------------------------------------------------------------------ */
/* ۴) Node.exe، ویزارد و راه‌اندازها                                     */
/* ------------------------------------------------------------------ */

await ensureNodeExe();
if (sha256(path.join(BUNDLE_DIR, 'node.exe')) === '') fail('node.exe copy failed.');

const installerSrc = path.join(ROOT, 'installer');
const installerDest = path.join(BUNDLE_DIR, 'installer');
fs.cpSync(installerSrc, installerDest, {
  recursive: true,
  filter: (src) => {
    const rel = path.relative(installerSrc, src).split(path.sep).join('/');
    return !/^tests(\/|$)/.test(rel) && !rel.endsWith('.test.mjs');
  },
});
for (const f of ['launch.mjs', 'cli.mjs', 'core/engine.mjs', 'wizard/server.mjs', 'ui/index.html', 'ui/app.js', 'ui/styles.css', 'win/apply-ops.ps1']) {
  if (!fs.existsSync(path.join(installerDest, f))) fail(`installer file missing from bundle: ${f}`);
}

const launcher = [
  '@echo off',
  'setlocal',
  'cd /d "%~dp0"',
  'if not exist "%~dp0node.exe" (',
  '  echo [ERROR] node.exe not found next to NetWatchSetup.cmd',
  '  exit /b 1',
  ')',
  '"%~dp0node.exe" "%~dp0installer\\launch.mjs" %*',
  'set "RC=%errorlevel%"',
  'exit /b %RC%',
  '',
].join('\r\n');
fs.writeFileSync(path.join(BUNDLE_DIR, 'NetWatchSetup.cmd'), launcher, 'utf8');

fs.writeFileSync(
  path.join(BUNDLE_DIR, 'README-SETUP.md'),
  `# NetWatch Setup ${pkg.version} — ویندوز ۶۴بیتی (کاملاً آفلاین)

این بسته به Node.js، npm، OpenSSL، Build و اینترنت نیاز ندارد. \`node.exe\`،
برنامهٔ آماده و ویزارد نصب همه داخل آن هستند.

## اجرا

۱. فایل \`${BUNDLE_NAME}.zip\` را در پوشهٔ جدا باز کنید (مثلاً \`C:\\Downloads\\NetWatchSetup\`).
۲. روی \`NetWatchSetup.cmd\` دابل‌کلیک کنید. مرورگر پیش‌فرض ویزارد را باز می‌کند.
۳. مرحله‌های نصب را کامل کنید:
   - مسیر نصب و مسیر ذخیرهٔ داده (پیشنهاد: جدا از پوشهٔ برنامه)
   - نام کاربری و رمز مدیر (فقط هش Argon2id ذخیره می‌شود)
   - آدرس شنود: \`127.0.0.1\` یا \`0.0.0.0\` برای شبکهٔ داخلی و پورت
   - HTTPS: ساخت CA محلی و گواهی سرور بدون OpenSSL و بدون اینترنت؛ تیک
     «اعتماد CA محلی در این کامپیوتر» را روشن بگذارید (به‌طور پیش‌فرض روشن است)
   - آزمایش خودکار سلامت و HTTPS

اگر ویزارد باز نشد، فایل را از خط فرمان (\`cmd\`) اجرا کنید؛ آدرس ویزارد در کنسول چاپ می‌شود.
ویزارد فقط روی \`127.0.0.1\` گوش می‌دهد و توکن یک‌بارمصرف دارد. پس از ۳۰ دقیقه بی‌کاری خودش بسته می‌شود.

## اگر صفحه روی «در حال آماده‌سازی مرکز پایش…» ماند

سرور سالم است، ولی مرورگر فایل‌های برنامه را بارگذاری نکرده است. معمولاً CA محلی
در همین کامپیوتر اعتماد نشده و هشدار گواهی HTTPS در Chrome/Edge رد شده است.

۱. CA را نصب کنید: تب «تنظیمات، تعمیر و حذف» ← بارگذاری تنظیمات ←
   «افزودن به مخزن کاربر جاری» ← اعمال. یا در cmd:
   \`certutil -user -addstore -f Root "<نصب>\certs\ca.crt"\`
۲. همهٔ پنجره‌های مرورگر را ببندید و دوباره باز کنید (یا Ctrl+F5 بزنید).
۳. اگر از Internet Explorer یا Edge قدیمی استفاده می‌کنید، Chrome، Edge یا Firefox
   جدید نصب و استفاده کنید.

## اعتماد به CA در کامپیوترهای دیگر (HTTPS بدون هشدار)

فایل \`netwatch-ca.crt\` را از دکمهٔ «دانلود ca.crt» در ویزارد یا از مسیر
\`<نصب>\\certs\\ca.crt\` بردارید. فقط همین فایل را در کلاینت‌ها نصب کنید؛
\`ca.key\` و \`server.key\` باید فقط روی سرور بمانند.

- **ویندوز:** \`certutil -addstore -f Root netwatch-ca.crt\` (مدیر) یا برای کاربر جاری
  \`certutil -user -addstore -f Root netwatch-ca.crt\` — Chrome و Edge از مخزن ویندوز استفاده می‌کنند.
- **Firefox:** Settings ← Privacy & Security ← Certificates ← View Certificates ← Authorities ← Import.
  (یا \`security.enterprise_roots.enabled = true\` برای استفاده از مخزن ویندوز)
- **Linux:** کپی به \`/usr/local/share/ca-certificates/netwatch-ca.crt\` و اجرای \`update-ca-certificates\`.
- **macOS:** \`sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain netwatch-ca.crt\`.

اثر انگشت SHA-256 گواهی CA در ویزارد نمایش داده می‌شود؛ قبل از نصب آن را مقایسه کنید.

## بروزرسانی

از پوشهٔ بستهٔ **جدید** \`NetWatchSetup.cmd\` را اجرا کنید و تب «بروزرسانی» را انتخاب کنید.
نصب موجود خودکار پیدا می‌شود. برنامه نرم متوقف می‌شود، پشتیبان تأییدشده از پایگاه‌داده
گرفته می‌شود، کد جدید جای \`app\` را می‌گیرد و در صورت خطا نسخهٔ قبلی و پایگاه‌داده
خودکار برمی‌گردند. داده، تنظیمات، گواهی‌ها و حساب مدیر دست‌نخورده می‌مانند.

## تنظیمات، تعمیر، بازگشت و حذف

تب «تنظیمات، تعمیر و حذف»: تغییر آدرس شنود/پورت، جابه‌جایی مسیر داده، تمدید یا
ساخت دوبارهٔ گواهی، اعتماد/حذف CA، تغییر رمز مدیر، بازگشت به نسخهٔ قبل و حذف برنامه
(با انتخاب نگه‌داشتن یا حذف داده‌ها).

## حالت بدون رابط (Unattended)

\`\`\`bat
echo {"password":"..."} | NetWatchSetup.cmd --unattended answers.json
\`\`\`

\`answers.json\` همان پارامترهای نصب است و نباید رمز داخل آن باشد. برای جزئیات به
\`docs/installer-ui.md\` مراجعه کنید.

## مسیرها و لاگ‌ها

- کد برنامه: \`<نصب>\\app\` — نسخهٔ قبلی برای بازگشت: \`<نصب>\\app.previous\`
- تنظیمات: \`<نصب>\\netwatch.config.json\` (غیرحساس؛ کلید موجود در این فایل بر متغیر محیطی اولویت دارد)
- داده‌ها: پیش‌فرض \`<نصب>\\data\` یا مسیر انتخابی؛ گواهی‌ها: پیش‌فرض \`<نصب>\\certs\`
- لاگ برنامه: \`<نصب>\\logs\\netwatch.out.log\` و \`netwatch.err.log\`
- لاگ ویزارد: \`<نصب>\\logs\\setup-*.log\` و \`%ProgramData%\\NetWatch\\logs\`
- اجرا/توقف/وضعیت دستی: \`<نصب>\\bin\\NetWatch.cmd\`، \`Stop-NetWatch.cmd\` و \`Status-NetWatch.cmd\`

جزئیات کامل: \`docs/installer-ui.md\`.
`,
  'utf8'
);

/* ------------------------------------------------------------------ */
/* ۵) Manifest، بررسی و آرشیو                                           */
/* ------------------------------------------------------------------ */

log('writing manifest.json…');
const manifest = writeManifest(BUNDLE_DIR, {
  meta: { name: 'netwatch-setup', version: pkg.version, target: 'win32-x64', node: NODE_VERSION },
});
const check = verifyManifest(BUNDLE_DIR);
if (!check.ok) fail(`manifest verification failed: ${check.errors.slice(0, 5).join(' | ')}`);
log(`manifest verified: ${manifest.files.length} files.`);

log('creating zip archive…');
let archive = ZIP_PATH;
const zip = spawnSync('zip', ['-qr', '-X', ZIP_PATH, BUNDLE_NAME], { cwd: OFFLINE_DIR, stdio: 'inherit' });
if (zip.error || zip.status !== 0) {
  archive = path.join(OFFLINE_DIR, `${BUNDLE_NAME}.tar.gz`);
  log('zip command failed; falling back to tar.gz…');
  const tar = spawnSync('tar', ['czf', archive, '-C', OFFLINE_DIR, BUNDLE_NAME], { stdio: 'inherit' });
  if (tar.error || tar.status !== 0) fail('archive was not created.');
}

log(`folder: ${path.relative(ROOT, BUNDLE_DIR)} (${human(dirSize(BUNDLE_DIR))})`);
log(`archive: ${path.relative(ROOT, archive)} (${human(fs.statSync(archive).size)})`);
log(`sha256: ${sha256(archive)}`);
console.log(`
Next steps:
  1) Transfer ${path.basename(archive)} to the offline Windows x64 machine.
  2) Extract it into a separate folder (not the install folder).
  3) Double-click NetWatchSetup.cmd and use the wizard.
`);

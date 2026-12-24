#!/usr/bin/env node
/**
 * NetWatch — ساخت گواهی داخلی برای اجرای HTTPS بدون اینترنت
 * ----------------------------------------------------------------
 * یک مرجع صدور گواهی (CA) محلی و یک گواهی سرور با نام‌های معتبر (SAN) برای
 * همان میزبان‌ها/IPهایی که سرویس روی آن‌ها شنود می‌کند می‌سازد. همه‌چیز محلی
 * و با crypto داخلی Node انجام می‌شود؛ نه OpenSSL سیستم لازم است و نه هیچ
 * درخواستی به اینترنت می‌رود.
 *
 *   npm run tls:setup                       # فقط localhost و 127.0.0.1
 *   npm run tls:setup -- 192.168.10.20 netwatch.local
 *   npm run tls:setup -- --force 10.0.0.5   # بازسازی گواهی‌های موجود (CA حفظ می‌شود)
 *   npm run tls:setup -- --new-ca 10.0.0.5  # CA تازه (کلاینت‌ها باید ca.crt جدید را وارد کنند)
 *   npm run tls:setup -- --out data/tls --json 192.168.10.20
 *
 * خروجی در `data/tls/`:
 *   ca.crt       → این فایل را در کلاینت‌ها به‌عنوان مرجع معتبر وارد کنید
 *   ca.key       → کلید CA؛ روی سرور بماند و هرگز توزیع نشود
 *   server.crt   → گواهی سرور
 *   server.key   → کلید سرور (فقط خواندنی برای مالک فایل)
 *
 * اجرای سرور با این گواهی‌ها:
 *   NETWATCH_TLS_DIR=data/tls npm start
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateCertificates } from '../tls-certs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const args = process.argv.slice(2);
const newCa = args.includes('--new-ca');
const force = args.includes('--force') || newCa;
const json = args.includes('--json');
let outDir = process.env.NETWATCH_TLS_DIR || path.join(ROOT, 'data', 'tls');
let days = 397;
let caDays = 3650;
const hosts = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--force' || a === '--new-ca' || a === '--json') continue;
  if (a === '--out') {
    outDir = path.resolve(args[++i] || outDir);
    continue;
  }
  if (a === '--days') {
    days = Number(args[++i]) || days;
    continue;
  }
  if (a === '--ca-days') {
    caDays = Number(args[++i]) || caDays;
    continue;
  }
  if (a.startsWith('--')) {
    console.error(`گزینهٔ ناشناخته: ${a}`);
    process.exit(2);
  }
  hosts.push(a);
}

try {
  const meta = await generateCertificates({ hosts, outDir, force, newCa, days, caDays });
  if (json) {
    console.log(JSON.stringify({ ok: true, ...meta }));
  } else {
    console.log(`\n  ساخت گواهی داخلی برای: ${meta.names.join(', ')}`);
    if (meta.reusedCa) console.log('  CA موجود دوباره استفاده می‌شود (گواهی سرور تازه اما معتبر برای همان اعتماد نصب‌شده).');
    console.log(`  گواهی سرور ساخته شد (${meta.names.length} نام معتبر).`);
    console.log(`  CA SHA-256: ${meta.caFingerprint256}`);
    console.log(`  اعتبار گواهی سرور تا: ${meta.serverNotAfter}`);
    console.log(`\n  فایل‌ها در: ${meta.dir}`);
    console.log('    ca.crt      → این فایل را در کلاینت‌ها به‌عنوان «مرجع معتبر» وارد کنید');
    console.log('    server.crt  server.key  ca.key (فقط روی سرور، محرمانه)');
    console.log('\n  تمدید بعدی گواهی سرور (بدون تغییر CA): npm run tls:setup -- --force <همان نام‌ها>');
    console.log('  اجرای سرویس با HTTPS:');
    console.log(`    NETWATCH_TLS_DIR=${path.relative(ROOT, meta.dir) || '.'} npm start`);
    console.log('  (برای ریدایرکت HTTP به HTTPS، متغیر NETWATCH_HTTP_PORT را هم تنظیم کنید.)\n');
  }
} catch (e) {
  console.error(`\n  خطا: ${e.message}\n`);
  process.exit(1);
}

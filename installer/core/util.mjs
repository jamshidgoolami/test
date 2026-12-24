/** ابزارهای مشترک هستهٔ نصب‌کننده */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function sha256File(file) {
  return sha256(fs.readFileSync(file));
}

export function isSubPath(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** ریشهٔ درایو/فایل‌سیستم هرگز نباید به‌عنوان مسیر نصب/داده پذیرفته شود. */
export function isFilesystemRoot(p) {
  const resolved = path.resolve(p);
  return path.dirname(resolved) === resolved;
}

export function assertSafeDir(dir, label = 'مسیر') {
  if (!dir || typeof dir !== 'string') throw Object.assign(new Error(`${label} مشخص نشده است.`), { code: 'BAD_PATH' });
  const resolved = path.resolve(dir);
  if (isFilesystemRoot(resolved)) {
    throw Object.assign(new Error(`${label} نمی‌تواند ریشهٔ درایو باشد: ${resolved}`), { code: 'BAD_PATH' });
  }
  return resolved;
}

export function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function writeFileAtomic(file, data, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data, { mode });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, mode);
  } catch {
    /* ویندوز chmod محدود است */
  }
}

export function writeJsonAtomic(file, value, mode = 0o644) {
  writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`, mode);
}

/** حذف مقاوم پوشه (مثل removeDir در اسکریپت بسته). */
export function removeDir(target) {
  if (!target) return;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (!fs.existsSync(target)) return;
    } catch {
      /* تلاش دوباره */
    }
    if (attempt < 4) {
      try {
        // eslint-disable-next-line no-empty
      } catch {}
    }
  }
  if (fs.existsSync(target)) {
    throw Object.assign(new Error(`حذف پوشه ناموفق بود: ${target}`), { code: 'RM_FAILED' });
  }
}

export function copyDir(src, dest, filter = null) {
  if (!fs.existsSync(src)) throw Object.assign(new Error(`پوشهٔ منبع پیدا نشد: ${src}`), { code: 'NOT_FOUND' });
  fs.mkdirSync(dest, { recursive: true });
  const opts = { recursive: true, dereference: false };
  if (typeof filter === 'function') opts.filter = filter;
  fs.cpSync(src, dest, opts);
}

export function copyFileIfExists(src, dest) {
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  try {
    fs.chmodSync(dest, 0o755);
  } catch {
    /* بی‌اثر */
  }
  return true;
}

export function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

export function human(bytes) {
  if (bytes > 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
}

/** حذف مقادیر حساس از شیء برای لاگ/رویداد */
export function redact(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redact);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (/password|secret|token/i.test(k)) out[k] = '[redacted]';
    else if (v && typeof v === 'object') out[k] = redact(v);
    else out[k] = v;
  }
  return out;
}

/** نام پیش‌فرض/معتبر فایل‌سیستم ویندوز: کاراکترهای غیرمجاز را رد می‌کند. */
export function validateWindowsPathSyntax(p) {
  if (typeof p !== 'string' || !p.trim()) return false;
  if (!/^[A-Za-z]:[\\/]|^\\\\/.test(p)) return false;
  if (/[<>"|?*\u0000-\u001f]/.test(p)) return false;
  return true;
}

/**
 * NetWatch — خواندن فایل تنظیمات نصب (`netwatch.config.json`)
 * ----------------------------------------------------------------
 * نصب‌کنندهٔ ویندوز تنظیمات غیرحساس را در این فایل کنار برنامه می‌نویسد:
 *
 *   { "schemaVersion": 1, "dataDir": "data", "tlsDir": "certs",
 *     "host": "0.0.0.0", "port": 8787, "httpPort": 0,
 *     "adminCidrs": "", "seedDemo": false }
 *
 * قاعدهٔ اولویت: کلیدی که در فایل تنظیمات هست بر متغیر محیطی و `.env`
 * اولویت دارد تا متغیرهای قدیمی ویندوز تنظیمات نصب را بی‌صدا عوض نکنند.
 * متغیر محیطی فقط کلیدهای نبوده در فایل را پر می‌کند. نصب‌های بدون این
 * فایل دقیقاً مثل قبل فقط از محیط می‌خوانند.
 *
 * مسیرهای نسبی نسبت به پوشهٔ همان فایل محاسبه می‌شوند؛ بنابراین برنامه
 * می‌تواند در `app/` باشد و تنظیمات در ریشهٔ نصب.
 */
import fs from 'node:fs';
import path from 'node:path';

export const CONFIG_SCHEMA_VERSION = 1;

/** هر کلید فایل به کدام متغیر(های) محیطی نگاشت می‌شود. */
const KEY_MAP = {
  host: ['HOST'],
  port: ['PORT'],
  dataDir: ['NETWATCH_DATA_DIR'],
  backupDir: ['NETWATCH_BACKUP_DIR'],
  tlsDir: ['NETWATCH_TLS_DIR', 'NETWATCH_TLS_CERT', 'NETWATCH_TLS_KEY', 'NETWATCH_TLS_CA'],
  httpPort: ['NETWATCH_HTTP_PORT'],
  adminCidrs: ['NETWATCH_ADMIN_ALLOWED_CIDRS'],
  seedDemo: ['NETWATCH_SEED_DEMO'],
  passwordMinLength: ['NETWATCH_PASSWORD_MIN_LENGTH'],
  passwordRequireComplexity: ['NETWATCH_PASSWORD_REQUIRE_COMPLEXITY'],
};

const ALLOWED_KEYS = new Set(['schemaVersion', ...Object.keys(KEY_MAP)]);

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * مسیرهای ممکن فایل تنظیمات: مقدار صریح NETWATCH_CONFIG، یا فایل کنار کد،
 * یا (وقتی کد در پوشهٔ app است) فایل در ریشهٔ نصب.
 */
export function configCandidates(env = process.env, root = null) {
  const explicit = String(env.NETWATCH_CONFIG || '').trim();
  if (explicit) return [{ path: path.resolve(explicit), explicit: true }];
  if (!root) return [];
  const list = [path.join(root, 'netwatch.config.json')];
  if (path.basename(root).toLowerCase() === 'app') {
    list.push(path.join(path.dirname(root), 'netwatch.config.json'));
  }
  return list.map((p) => ({ path: p, explicit: false }));
}

/**
 * خواندن و اعتبارسنجی فایل تنظیمات. خطاها برگردانده می‌شوند (نه پرتاب)
 * تا config.js آن‌ها را همراه خطاهای دیگر در ConfigError جمع کند.
 */
export function readConfigFile(filePath) {
  const errors = [];
  const warnings = [];
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    return { config: null, errors: [`خواندن فایل تنظیمات ناموفق بود (${filePath}): ${e.message}`], warnings };
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { config: null, errors: [`فایل تنظیمات نامعتبر است (${filePath}): ${e.message}`], warnings };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { config: null, errors: [`فایل تنظیمات باید یک شیء JSON باشد: ${filePath}`], warnings };
  }
  for (const key of Object.keys(data)) {
    if (!ALLOWED_KEYS.has(key)) errors.push(`کلید ناشناخته در فایل تنظیمات: ${key}`);
  }
  if (data.schemaVersion !== undefined && data.schemaVersion !== CONFIG_SCHEMA_VERSION) {
    errors.push(`نسخهٔ قالب فایل تنظیمات پشتیبانی نمی‌شود: ${String(data.schemaVersion)}`);
  }
  if (data.host !== undefined && !isNonEmptyString(data.host)) errors.push('host در فایل تنظیمات باید متن غیرخالی باشد.');
  if (data.port !== undefined && (!isInt(data.port) || data.port < 1 || data.port > 65535)) {
    errors.push('port در فایل تنظیمات باید عدد صحیح ۱ تا ۶۵۵۳۵ باشد.');
  }
  if (data.httpPort !== undefined && (!isInt(data.httpPort) || data.httpPort < 0 || data.httpPort > 65535)) {
    errors.push('httpPort در فایل تنظیمات باید عدد صحیح ۰ تا ۶۵۵۳۵ باشد.');
  }
  for (const key of ['dataDir', 'backupDir', 'tlsDir']) {
    if (data[key] !== undefined && data[key] !== null && typeof data[key] !== 'string') {
      errors.push(`${key} در فایل تنظیمات باید متن باشد.`);
    }
  }
  if (data.adminCidrs !== undefined && data.adminCidrs !== null && typeof data.adminCidrs !== 'string') {
    errors.push('adminCidrs در فایل تنظیمات باید متن باشد.');
  }
  if (data.seedDemo !== undefined && typeof data.seedDemo !== 'boolean') {
    errors.push('seedDemo در فایل تنظیمات باید true یا false باشد.');
  }
  if (
    data.passwordMinLength !== undefined &&
    (!isInt(data.passwordMinLength) || data.passwordMinLength < 8 || data.passwordMinLength > 128)
  ) {
    errors.push('passwordMinLength در فایل تنظیمات باید عدد صحیح ۸ تا ۱۲۸ باشد.');
  }
  if (data.passwordRequireComplexity !== undefined && typeof data.passwordRequireComplexity !== 'boolean') {
    errors.push('passwordRequireComplexity در فایل تنظیمات باید true یا false باشد.');
  }
  if (errors.length) return { config: null, errors, warnings };
  return {
    config: { schemaVersion: CONFIG_SCHEMA_VERSION, ...data },
    errors,
    warnings,
  };
}

/**
 * ساخت محیط مؤثر از فایل تنظیمات + محیط. خروجی یک شیء محیطی تازه است؛
 * process.env تغییر نمی‌کند.
 *
 * @returns {{env: object, path: string|null, errors: string[], warnings: string[]}}
 */
export function resolveConfigEnv(env = process.env, { root = null, readFile = readConfigFile } = {}) {
  const baseEnv = { ...env };
  const candidates = configCandidates(baseEnv, root);
  let selected = null;
  let explicitMissing = null;
  for (const c of candidates) {
    if (fs.existsSync(c.path)) {
      selected = c;
      break;
    }
    if (c.explicit) explicitMissing = c.path;
  }
  if (explicitMissing) {
    return {
      env: baseEnv,
      path: null,
      errors: [`فایل تنظیمات مشخص‌شده با NETWATCH_CONFIG پیدا نشد: ${explicitMissing}`],
      warnings: [],
    };
  }
  if (!selected) return { env: baseEnv, path: null, errors: [], warnings: [] };

  const loaded = readFile(selected.path);
  if (loaded.errors.length) {
    return { env: baseEnv, path: selected.path, errors: loaded.errors, warnings: loaded.warnings || [] };
  }
  const cfg = loaded.config;
  const dir = path.dirname(selected.path);
  const rel = (value) => {
    const v = String(value || '').trim();
    if (!v) return '';
    return path.isAbsolute(v) ? path.normalize(v) : path.resolve(dir, v);
  };
  const merged = { ...baseEnv };
  const warnings = [...(loaded.warnings || [])];
  const setKey = (envKey, value) => {
    const had = baseEnv[envKey] !== undefined && String(baseEnv[envKey]).trim() !== '';
    if (had && String(baseEnv[envKey]) !== String(value)) {
      warnings.push(`متغیر محیطی ${envKey} نادیده گرفته شد چون در فایل تنظیمات مقدار دارد.`);
    }
    if (value === undefined || value === null || value === '') delete merged[envKey];
    else merged[envKey] = String(value);
  };
  const clearEnvKeys = (keys) => {
    const present = keys.filter((k) => baseEnv[k] !== undefined && String(baseEnv[k]).trim() !== '');
    if (present.length) {
      warnings.push(`متغیر محیطی ${present.join('، ')} نادیده گرفته شد چون تنظیمات TLS در فایل تنظیمات آمده است.`);
    }
    for (const k of keys) delete merged[k];
  };

  if (cfg.host !== undefined) setKey('HOST', cfg.host.trim());
  if (cfg.port !== undefined) setKey('PORT', cfg.port);
  if (cfg.dataDir !== undefined) setKey('NETWATCH_DATA_DIR', rel(cfg.dataDir));
  if (cfg.backupDir !== undefined) setKey('NETWATCH_BACKUP_DIR', rel(cfg.backupDir));
  if (cfg.httpPort !== undefined) setKey('NETWATCH_HTTP_PORT', cfg.httpPort);
  if (cfg.adminCidrs !== undefined) setKey('NETWATCH_ADMIN_ALLOWED_CIDRS', String(cfg.adminCidrs || '').trim());
  if (cfg.seedDemo !== undefined) setKey('NETWATCH_SEED_DEMO', cfg.seedDemo ? '1' : '0');
  if (cfg.passwordMinLength !== undefined) setKey('NETWATCH_PASSWORD_MIN_LENGTH', cfg.passwordMinLength);
  if (cfg.passwordRequireComplexity !== undefined) {
    setKey('NETWATCH_PASSWORD_REQUIRE_COMPLEXITY', cfg.passwordRequireComplexity ? '1' : '0');
  }
  if (cfg.tlsDir !== undefined) {
    clearEnvKeys(KEY_MAP.tlsDir);
    const tlsDir = rel(cfg.tlsDir);
    if (tlsDir) merged.NETWATCH_TLS_DIR = tlsDir;
  }
  // NETWATCH_DATA_DIR / NETWATCH_TLS_DIR خالی نباید در محیط بماند
  for (const k of ['NETWATCH_DATA_DIR', 'NETWATCH_TLS_DIR', 'NETWATCH_BACKUP_DIR']) {
    if (merged[k] === '') delete merged[k];
  }
  return { env: merged, path: selected.path, errors: [], warnings };
}

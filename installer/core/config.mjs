/**
 * تنظیمات نصب — همان قالب `netwatch.config.json` که برنامه می‌خواند.
 * مسیرهای داخل فایل نسبت به پوشهٔ همان فایل (ریشهٔ نصب) ذخیره می‌شوند.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { assertSafeDir, isSubPath, readJsonSafe, writeJsonAtomic } from './util.mjs';

export const CONFIG_SCHEMA_VERSION = 1;
export const CONFIG_FILE = 'netwatch.config.json';
const HOST_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const ALLOWED = new Set([
  'schemaVersion',
  'dataDir',
  'backupDir',
  'tlsDir',
  'host',
  'port',
  'httpPort',
  'adminCidrs',
  'seedDemo',
  'passwordMinLength',
  'passwordRequireComplexity',
]);

export function isValidHost(host) {
  const h = String(host || '').trim();
  return net.isIP(h) !== 0 || (h.length > 0 && h.length <= 253 && HOST_RE.test(h));
}

export function isValidPort(port, { allowZero = false } = {}) {
  const n = Number(port);
  return Number.isInteger(n) && n >= (allowZero ? 0 : 1) && n <= 65535;
}

export function validateConfig(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['پیکربندی نامعتبر است.'];
  for (const key of Object.keys(raw)) if (!ALLOWED.has(key)) errors.push(`کلید ناشناخته در تنظیمات: ${key}`);
  if (raw.schemaVersion !== CONFIG_SCHEMA_VERSION) errors.push('نسخهٔ قالب تنظیمات پشتیبانی نمی‌شود.');
  if (!isValidHost(raw.host)) errors.push('آدرس شنود (host) باید IP یا نام میزبان معتبر باشد.');
  if (!isValidPort(raw.port)) errors.push('پورت باید عدد صحیح ۱ تا ۶۵۵۳۵ باشد.');
  if (raw.httpPort !== undefined && !isValidPort(raw.httpPort, { allowZero: true })) {
    errors.push('پورت ریدایرکت HTTP باید عدد صحیح ۰ تا ۶۵۵۳۵ باشد.');
  }
  if (typeof raw.dataDir !== 'string' || !raw.dataDir.trim()) errors.push('مسیر داده مشخص نشده است.');
  if (raw.tlsDir !== undefined && raw.tlsDir !== '' && typeof raw.tlsDir !== 'string') {
    errors.push('مسیر گواهی‌ها نامعتبر است.');
  }
  if (raw.adminCidrs !== undefined && raw.adminCidrs !== '' && typeof raw.adminCidrs !== 'string') {
    errors.push('محدودهٔ IP مدیر نامعتبر است.');
  }
  return errors;
}

function toStoredPath(installDir, abs) {
  const rel = path.relative(path.resolve(installDir), path.resolve(abs));
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  return path.resolve(abs);
}

export function configPathFor(installDir) {
  return path.join(path.resolve(installDir), CONFIG_FILE);
}

export function readConfigFile(installDir) {
  return readJsonSafe(configPathFor(installDir));
}

/** مسیرهای مؤثر از روی تنظیمات ذخیره‌شده یا ورودی خام. */
export function resolveConfig(installDir, raw = null) {
  const root = path.resolve(installDir);
  const cfg = raw || readConfigFile(root);
  if (!cfg) return null;
  const cfgDir = root;
  const resolveIn = (value, fallback) => {
    const v = String(value ?? fallback ?? '').trim();
    if (!v) return '';
    return path.isAbsolute(v) ? path.normalize(v) : path.resolve(cfgDir, v);
  };
  const tlsDir = resolveIn(cfg.tlsDir, '');
  return {
    installDir: root,
    configDir: cfgDir,
    configPath: configPathFor(root),
    raw: cfg,
    schemaVersion: cfg.schemaVersion,
    dataDir: resolveIn(cfg.dataDir, 'data'),
    backupDir: cfg.backupDir ? resolveIn(cfg.backupDir, '') : '',
    tlsDir,
    tlsEnabled: Boolean(tlsDir),
    host: String(cfg.host || '127.0.0.1').trim(),
    port: Number(cfg.port),
    httpPort: Number(cfg.httpPort || 0),
    adminCidrs: String(cfg.adminCidrs || '').trim(),
    seedDemo: cfg.seedDemo === true,
    passwordMinLength: cfg.passwordMinLength,
    passwordRequireComplexity: cfg.passwordRequireComplexity,
    caPath: tlsDir ? path.join(tlsDir, 'ca.crt') : null,
    serverCertPath: tlsDir ? path.join(tlsDir, 'server.crt') : null,
    serverKeyPath: tlsDir ? path.join(tlsDir, 'server.key') : null,
  };
}

/** ساخت شیء قابل ذخیره در فایل تنظیمات از مسیرهای مطلق. */
export function buildStoredConfig(installDir, input) {
  const root = path.resolve(installDir);
  const dataDir = assertSafeDir(input.dataDir, 'مسیر داده');
  const tlsDir = input.tlsDir ? assertSafeDir(input.tlsDir, 'مسیر گواهی‌ها') : '';
  const raw = {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    dataDir: toStoredPath(root, dataDir),
    tlsDir: tlsDir ? toStoredPath(root, tlsDir) : '',
    host: String(input.host || '127.0.0.1').trim(),
    port: Number(input.port),
    httpPort: Number(input.httpPort || 0),
    adminCidrs: String(input.adminCidrs || '').trim(),
    seedDemo: input.seedDemo === true,
  };
  if (input.passwordMinLength !== undefined) raw.passwordMinLength = Number(input.passwordMinLength);
  if (input.passwordRequireComplexity !== undefined) raw.passwordRequireComplexity = input.passwordRequireComplexity === true;
  const errors = validateConfig(raw);
  if (errors.length) throw Object.assign(new Error(errors.join(' ')), { code: 'BAD_CONFIG', errors });
  return raw;
}

export function writeConfig(installDir, input, { resolved = false } = {}) {
  const root = path.resolve(installDir);
  const raw = resolved ? buildStoredConfig(root, input) : input;
  const errors = validateConfig(raw);
  if (errors.length) throw Object.assign(new Error(errors.join(' ')), { code: 'BAD_CONFIG', errors });
  writeJsonAtomic(configPathFor(root), raw, 0o644);
  return { raw, resolved: resolveConfig(root, raw) };
}

export function isInsideInstall(installDir, target) {
  return isSubPath(installDir, target);
}

export function configFileExists(installDir) {
  return fs.existsSync(configPathFor(installDir));
}

export default {
  CONFIG_FILE,
  CONFIG_SCHEMA_VERSION,
  validateConfig,
  isValidHost,
  isValidPort,
  configPathFor,
  readConfigFile,
  resolveConfig,
  buildStoredConfig,
  writeConfig,
  isInsideInstall,
  configFileExists,
};

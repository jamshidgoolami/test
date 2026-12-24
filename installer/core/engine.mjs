/**
 * NetWatch — هستهٔ نصب‌کننده (مشترک بین ویزارد وب و حالت خط فرمان)
 * ----------------------------------------------------------------
 * همهٔ کارهای نصب، بروزرسانی، بازگشت، تنظیمات و حذف در همین فایل است.
 * ویزارد فقط ورودی می‌گیرد و رویدادها را نشان می‌دهد؛ هیچ عملیات فایلی
 * در مرورگر انجام نمی‌شود.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

import {
  assertSafeDir,
  copyDir,
  copyFileIfExists,
  isSubPath,
  readJsonSafe,
  redact,
  removeDir,
  sha256,
  sleep,
  writeFileAtomic,
  writeJsonAtomic,
} from './util.mjs';
import {
  buildStoredConfig,
  configFileExists,
  configPathFor,
  isValidHost,
  isValidPort,
  readConfigFile,
  resolveConfig,
  writeConfig,
} from './config.mjs';
import {
  buildUrls,
  certificateNames,
  listLanAddresses,
  machineNames,
} from './network.mjs';
import { checkPort, isPortListening } from './ports.mjs';
import { verifyManifest } from './manifest.mjs';
import {
  buildCleanEnv,
  isProcessAlive,
  readControlInfo,
  requestGracefulStop,
  spawnApp,
  tailFile,
  waitForHealth,
} from './process.mjs';
import { createPlatform } from './platform.mjs';

const NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const APP_PKG_NAME = 'netping-monitor';

function fail(code, message, extra = null) {
  const err = new Error(message);
  err.code = code;
  if (extra) err.detail = extra;
  return err;
}

function versionOf(dir) {
  const pkg = readJsonSafe(path.join(dir, 'package.json'));
  return pkg && typeof pkg.version === 'string' ? pkg.version : null;
}

function isDirEmptyOrMissing(dir) {
  if (!fs.existsSync(dir)) return true;
  try {
    return fs.readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

function readPemFile(file) {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

function dbFilePresent(cfg) {
  return Boolean(cfg && cfg.dataDir && fs.existsSync(path.join(cfg.dataDir, 'netwatch.db')));
}

function isLoopbackHost(host) {
  return ['127.0.0.1', 'localhost', '::1'].includes(String(host || '').trim());
}

function validateExtraNames(names) {
  for (const raw of names || []) {
    const n = String(raw || '').trim();
    if (!n) continue;
    if (net.isIP(n) || NAME_RE.test(n)) continue;
    throw fail('BAD_TLS_NAME', `نام یا آدرس نامعتبر برای گواهی: «${n}»`);
  }
}

export class InstallerEngine {
  /**
   * @param {object} options
   * @param {string} options.bundleDir پوشهٔ بستهٔ نصب (شامل app/ و node.exe)
   * @param {object} [options.platform]
   * @param {string} [options.metaDir] محل installs.json (پیش‌فرض ProgramData/NetWatch)
   * @param {string} [options.runtimeExe] Node اجراکننده (پیش‌فرض node.exe بسته یا Node جاری)
   * @param {(ctx:object)=>(any|Promise<any>)} [options.healthCheck] تزریق تست
   */
  constructor({
    bundleDir,
    platform = createPlatform(),
    metaDir = null,
    runtimeExe = null,
    healthCheck = null,
    copyRuntime = null,
    onEvent = null,
    defaultPort = 8787,
    env = process.env,
  } = {}) {
    this.bundleDir = path.resolve(bundleDir);
    this.appSrc = path.join(this.bundleDir, 'app');
    if (!fs.existsSync(this.appSrc)) throw fail('BAD_BUNDLE', `پوشهٔ app در بسته پیدا نشد: ${this.appSrc}`);
    this.pkg = readJsonSafe(path.join(this.appSrc, 'package.json'));
    if (!this.pkg || this.pkg.name !== APP_PKG_NAME) {
      throw fail('BAD_BUNDLE', 'بستهٔ نصب، NetWatch معتبر نیست (package.json برنامه پیدا نشد).');
    }
    this.version = String(this.pkg.version || 'unknown');
    this.platform = platform;
    this.metaDir = metaDir || platform.metadataDir();
    this.bundleNode = path.join(this.bundleDir, 'node.exe');
    if (runtimeExe) {
      this.runtimeExe = path.resolve(runtimeExe);
      this.copyRuntime = copyRuntime === true;
    } else if (fs.existsSync(this.bundleNode)) {
      this.runtimeExe = this.bundleNode;
      this.copyRuntime = copyRuntime !== false;
    } else {
      this.runtimeExe = process.execPath;
      this.copyRuntime = copyRuntime === true;
    }
    this.healthCheck = healthCheck;
    this.onEvent = onEvent;
    this.defaultPort = defaultPort;
    this.env = env;
    this.healthCalls = 0;
  }

  /* ------------------------------------------------------------------ */
  /* رویدادها و لاگ                                                     */
  /* ------------------------------------------------------------------ */

  _emit(onEvent, event) {
    const ev = { ts: Date.now(), ...event };
    try {
      onEvent?.(ev);
    } catch {
      /* خطای شنونده نباید عملیات را متوقف کند */
    }
    try {
      this.onEvent?.(ev);
    } catch {
      /* بی‌اثر */
    }
  }

  _step(onEvent, key, label, status = 'start', extra = {}) {
    this._emit(onEvent, { type: 'step', key, label, status, ...extra });
  }

  _log(onEvent, message, level = 'info', extra = {}) {
    this._emit(onEvent, { type: 'log', level, message, ...extra });
  }

  /* ------------------------------------------------------------------ */
  /* متادیتای نصب                                                       */
  /* ------------------------------------------------------------------ */

  _metaFile() {
    return path.join(this.metaDir, 'installs.json');
  }

  _readMeta() {
    const m = readJsonSafe(this._metaFile());
    if (!m || typeof m !== 'object' || !m.installs || typeof m.installs !== 'object') {
      return { schemaVersion: 1, installs: {} };
    }
    return m;
  }

  _writeMeta(meta) {
    writeJsonAtomic(this._metaFile(), { schemaVersion: 1, installs: meta.installs || {} }, 0o644);
  }

  _metaKey(installDir) {
    const abs = path.resolve(installDir);
    return this.platform.isWindows ? abs.toLowerCase() : abs;
  }

  _recordInstall(entry) {
    const meta = this._readMeta();
    meta.installs[this._metaKey(entry.installDir)] = entry;
    this._writeMeta(meta);
  }

  _removeRecord(installDir) {
    const meta = this._readMeta();
    delete meta.installs[this._metaKey(installDir)];
    this._writeMeta(meta);
  }

  _metaEntry(installDir) {
    if (!installDir) return null;
    return this._readMeta().installs[this._metaKey(installDir)] || null;
  }

  detectInstalls() {
    const meta = this._readMeta();
    const seen = new Set();
    const out = [];
    for (const entry of Object.values(meta.installs)) {
      if (!entry?.installDir) continue;
      const key = this._metaKey(entry.installDir);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!fs.existsSync(entry.installDir)) continue;
      const info = this.inspectInstallDir(entry.installDir);
      out.push({ ...entry, ...info, meta: entry });
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* بررسی مسیرها و تنظیمات                                             */
  /* ------------------------------------------------------------------ */

  defaultPaths() {
    const home = os.homedir();
    let installDir;
    if (this.platform.isWindows) {
      const admin = this.platform.isAdmin();
      installDir = admin
        ? 'C:\\NetWatch'
        : path.join(this.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'NetWatch');
    } else {
      installDir = path.join(home, 'NetWatch');
    }
    // در تست‌ها مسیر پیش‌فرض فقط نمایشی است؛ نصب واقعی همیشه مسیر صریح می‌گیرد.
    return {
      installDir,
      dataDir: path.join(installDir, 'data'),
      tlsDir: path.join(installDir, 'certs'),
      host: '127.0.0.1',
      port: this.defaultPort,
      httpPort: 0,
    };
  }

  systemInfo() {
    const paths = this.defaultPaths();
    const lanAddresses = listLanAddresses();
    return {
      version: this.version,
      node: process.versions.node,
      platform: {
        name: process.platform,
        isWindows: this.platform.isWindows,
        isAdmin: Boolean(this.platform.isAdmin?.()),
        arch: process.arch,
      },
      defaults: paths,
      lanAddresses,
      hostnames: machineNames(),
      suggestedCertNames: certificateNames({ host: paths.host, extra: [], lan: lanAddresses }),
      installs: this.detectInstalls(),
    };
  }

  _validateInstallParams(params = {}) {
    const errors = [];
    const installDir = assertSafeDir(params.installDir, 'مسیر نصب');
    const dataDir = assertSafeDir(params.dataDir || path.join(installDir, 'data'), 'مسیر داده');
    const useTls = params.useTls !== false;
    const tlsDir = useTls ? assertSafeDir(params.tlsDir || path.join(installDir, 'certs'), 'مسیر گواهی‌ها') : '';
    const host = String(params.host || '127.0.0.1').trim();
    const port = Number(params.port);
    const httpPort = Number(params.httpPort || 0);
    if (!isValidHost(host)) errors.push('آدرس شنود (host) باید IP یا نام میزبان معتبر باشد.');
    if (!isValidPort(port)) errors.push('پورت باید عدد صحیح ۱ تا ۶۵۵۳۵ باشد.');
    if (!isValidPort(httpPort, { allowZero: true })) errors.push('پورت ریدایرکت HTTP باید ۰ تا ۶۵۵۳۵ باشد.');
    if (httpPort && httpPort === port) errors.push('پورت اصلی و پورت ریدایرکت HTTP نباید یکی باشند.');
    if (String(params.adminCidrs || '').trim() && !/^[0-9a-fA-F:./,\s-]+$/.test(String(params.adminCidrs))) {
      errors.push('محدودهٔ IP مدیر نامعتبر است.');
    }
    const appDir = path.join(installDir, 'app');
    if (dataDir === installDir) errors.push('مسیر داده نباید با ریشهٔ نصب یکی باشد.');
    if (isSubPath(appDir, dataDir)) errors.push('مسیر داده نباید داخل پوشهٔ app باشد.');
    if (isSubPath(dataDir, installDir)) errors.push('مسیر داده نباید پوشهٔ نصب را در بر بگیرد.');
    if (!isLoopbackHost(host) && host !== '0.0.0.0' && host !== '::') {
      // IP یا نام مشخص دیگر اشکالی ندارد
    } else if (isLoopbackHost(host) && String(params.adminCidrs || '').trim() === '') {
      // محدودیت شبکه‌ای برای loopback لازم نیست
    }
    if (useTls) {
      if (tlsDir === installDir) errors.push('مسیر گواهی‌ها نباید با ریشهٔ نصب یکی باشد.');
      if (isSubPath(appDir, tlsDir)) errors.push('مسیر گواهی‌ها نباید داخل پوشهٔ app باشد.');
      if (isSubPath(tlsDir, installDir)) errors.push('مسیر گواهی‌ها نباید پوشهٔ نصب را در بر بگیرد.');
      if (isSubPath(tlsDir, dataDir) || isSubPath(dataDir, tlsDir)) errors.push('مسیر داده و گواهی‌ها نباید داخل هم باشند.');
    }
    if (isSubPath(installDir, this.bundleDir) || isSubPath(this.bundleDir, installDir)) {
      errors.push('مسیر نصب نباید با پوشهٔ بستهٔ نصب یکی یا داخل آن باشد. بسته را در پوشهٔ جدا باز کنید.');
    }
    if (errors.length) throw fail('BAD_CONFIG', errors.join(' '), { errors });
    let certNames = [];
    if (useTls) {
      validateExtraNames(params.tlsNames || []);
      certNames = certificateNames({ host, extra: params.tlsNames || [], lan: listLanAddresses() });
    }
    const stored = buildStoredConfig(installDir, {
      dataDir,
      tlsDir,
      host,
      port,
      httpPort,
      adminCidrs: params.adminCidrs || '',
      seedDemo: params.seedDemo === true,
    });
    const resolved = resolveConfig(installDir, stored);
    return { installDir, dataDir, tlsDir, host, port, httpPort, useTls, certNames, stored, resolved };
  }

  /** بررسی مسیر/نصب موجود برای نمایش در ویزارد. */
  inspectInstallDir(installDirInput) {
    if (!installDirInput) return { installDir: '', exists: false };
    const installDir = path.resolve(installDirInput);
    const exists = fs.existsSync(installDir);
    const appDir = path.join(installDir, 'app');
    const hasApp = fs.existsSync(path.join(appDir, 'package.json'));
    const hasConfig = configFileExists(installDir);
    const hasLegacy = !hasApp && fs.existsSync(path.join(installDir, 'package.json')) && fs.existsSync(path.join(installDir, 'server', 'index.js'));
    const resolved = hasConfig ? resolveConfig(installDir) : null;
    const version = hasApp ? versionOf(appDir) : hasLegacy ? versionOf(installDir) : null;
    let meta = null;
    try {
      meta = this._metaEntry(installDir);
    } catch {
      meta = null;
    }
    const tlsInfo = resolved?.tlsEnabled ? this.inspectCerts(resolved.tlsDir).summary : null;
    return {
      installDir,
      exists,
      hasApp,
      hasConfig,
      hasLegacy,
      installed: hasApp || hasLegacy,
      version,
      config: resolved
        ? {
            dataDir: resolved.dataDir,
            tlsDir: resolved.tlsDir,
            host: resolved.host,
            port: resolved.port,
            httpPort: resolved.httpPort,
            adminCidrs: resolved.adminCidrs,
            seedDemo: resolved.seedDemo,
            useTls: resolved.tlsEnabled,
          }
        : null,
      dataDir: resolved?.dataDir || path.join(installDir, 'data'),
      dbExists: resolved ? dbFilePresent(resolved) : fs.existsSync(path.join(installDir, 'data', 'netwatch.db')),
      tls: tlsInfo,
      meta,
    };
  }

  /** بررسی مسیرهای نصب تازه (بدون تغییر چیزی). */
  inspectInstallPaths(params = {}) {
    const installDir = params.installDir ? path.resolve(params.installDir) : '';
    const dataDir = params.dataDir ? path.resolve(params.dataDir) : installDir ? path.join(installDir, 'data') : '';
    const tlsDir = params.tlsDir ? path.resolve(params.tlsDir) : installDir ? path.join(installDir, 'certs') : '';
    return {
      installDir,
      installExists: installDir ? fs.existsSync(installDir) : false,
      installDirEmpty: installDir ? isDirEmptyOrMissing(installDir) : true,
      installed: installDir ? this.inspectInstallDir(installDir).installed : false,
      dataDir,
      dataExists: dataDir ? fs.existsSync(dataDir) : false,
      dbExists: dataDir ? fs.existsSync(path.join(dataDir, 'netwatch.db')) : false,
      tlsDir,
      tlsExists: tlsDir ? fs.existsSync(tlsDir) : false,
    };
  }

  /* ------------------------------------------------------------------ */
  /* گواهی‌ها                                                            */
  /* ------------------------------------------------------------------ */

  inspectCerts(tlsDir) {
    const errors = [];
    const summary = {
      ok: false,
      dir: tlsDir,
      names: [],
      caFingerprint256: null,
      serverFingerprint256: null,
      serverNotAfter: null,
      caNotAfter: null,
    };
    if (!tlsDir) return { summary: { ...summary, errors: ['مسیر گواهی تنظیم نشده است.'] }, ok: false };
    try {
      const ca = new crypto.X509Certificate(fs.readFileSync(path.join(tlsDir, 'ca.crt')));
      const server = new crypto.X509Certificate(fs.readFileSync(path.join(tlsDir, 'server.crt')));
      summary.caFingerprint256 = ca.fingerprint256;
      summary.serverFingerprint256 = server.fingerprint256;
      summary.serverNotAfter = server.validTo;
      summary.caNotAfter = ca.validTo;
      if (!ca.ca) errors.push('فایل ca.crt مرجع صدور معتبر نیست.');
      if (!server.verify(ca.publicKey)) errors.push('امضای گواهی سرور با CA محلی معتبر نیست.');
      if (!server.checkIssued(ca)) errors.push('گواهی سرور با این CA صادر نشده است.');
      if (Date.parse(server.validTo) < Date.now()) errors.push('گواهی سرور منقضی شده است.');
      if (Date.parse(ca.validTo) < Date.now()) errors.push('CA محلی منقضی شده است.');
      const san = server.subjectAltName || '';
      summary.names = san
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => (s.startsWith('DNS:') ? s.slice(4) : s.startsWith('IP Address:') ? s.slice(11) : s));
      const keyPem = readPemFile(path.join(tlsDir, 'server.key'));
      const keyObj = keyPem ? crypto.createPrivateKey(keyPem) : null;
      if (keyObj) {
        const pub = crypto.createPublicKey(keyObj);
        const certPub = server.publicKey.export({ type: 'spki', format: 'der' });
        const keyPub = pub.export({ type: 'spki', format: 'der' });
        if (!certPub.equals(keyPub)) errors.push('کلید خصوصی سرور با گواهی سرور تطبیق ندارد.');
      } else {
        errors.push('فایل server.key پیدا نشد.');
      }
    } catch (e) {
      errors.push(`خواندن گواهی‌ها ناموفق بود: ${e.message}`);
    }
    summary.errors = errors;
    summary.ok = errors.length === 0;
    return { summary, ok: summary.ok, errors };
  }

  verifyCertsCover(tlsDir, names) {
    const errors = [];
    try {
      const cert = new crypto.X509Certificate(fs.readFileSync(path.join(tlsDir, 'server.crt')));
      for (const n of names) {
        if (n === '::1') continue; // وجود ::1 در SAN به‌طور جداگانه بررسی می‌شود
        const covered = net.isIP(n) ? Boolean(cert.checkIP(n)) : Boolean(cert.checkHost(n, { subject: 'default' }));
        if (!covered) errors.push(`گواهی سرور نام «${n}» را پوشش نمی‌دهد.`);
      }
    } catch (e) {
      errors.push(`بررسی گواهی ناموفق بود: ${e.message}`);
    }
    return { ok: errors.length === 0, errors };
  }

  /* ------------------------------------------------------------------ */
  /* اجرای اسکریپت‌های برنامهٔ نصب‌شده                                     */
  /* ------------------------------------------------------------------ */

  _nodeFor(appDir) {
    const local = path.join(appDir, 'node.exe');
    return fs.existsSync(local) ? local : this.runtimeExe;
  }

  _runScript({ appDir, script, args = [], input = '', envExtra = {}, timeoutMs = 180000, nodeExe = null }) {
    const node = nodeExe || this._nodeFor(appDir);
    const env = buildCleanEnv({
      NODE_ENV: 'production',
      NETWATCH_LOG_STREAM: 'stderr',
      ...envExtra,
    });
    const res = spawnSync(node, [script, ...args], {
      cwd: appDir,
      env,
      input: input ?? '',
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    return {
      status: res.status,
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      error: res.error || null,
      signal: res.signal || null,
    };
  }

  _parseJsonOutput(res) {
    const text = String(res.stdout || '').trim();
    if (!text) return null;
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        /* خط بعدی */
      }
    }
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  _setupStatus({ appDir, nodeExe = null, cfg }) {
    const res = this._runScript({
      appDir,
      nodeExe,
      script: path.join('server', 'scripts', 'admin-init.mjs'),
      args: ['--status'],
      envExtra: { NETWATCH_CONFIG: cfg.configPath },
      timeoutMs: 60000,
    });
    const data = this._parseJsonOutput(res);
    if (res.status !== 0 || !data || data.ok !== true) {
      throw fail(
        'ADMIN_STATUS_FAILED',
        `بررسی وضعیت حساب مدیر ناموفق بود: ${(res.stderr || res.stdout || res.error?.message || '').slice(0, 300)}`
      );
    }
    return data;
  }

  _createAdmin({ appDir, nodeExe = null, cfg, admin }) {
    const res = this._runScript({
      appDir,
      nodeExe,
      script: path.join('server', 'scripts', 'admin-init.mjs'),
      input: JSON.stringify({
        username: admin.username,
        password: admin.password,
        confirmPassword: admin.password,
        displayName: admin.displayName || 'مدیر سامانه',
      }),
      envExtra: { NETWATCH_CONFIG: cfg.configPath },
      timeoutMs: 120000,
    });
    const data = this._parseJsonOutput(res);
    if (res.status !== 0 || !data || data.ok !== true) {
      throw fail('ADMIN_CREATE_FAILED', `ساخت حساب مدیر ناموفق بود: ${data?.error || (res.stderr || '').slice(0, 300) || 'خطای ناشناخته'}`);
    }
    return data.user || null;
  }

  _resetAdmin({ appDir, nodeExe = null, cfg, username, password }) {
    const res = this._runScript({
      appDir,
      nodeExe,
      script: path.join('server', 'scripts', 'admin-init.mjs'),
      args: ['--reset', username || ''],
      input: JSON.stringify({ username, password }),
      envExtra: { NETWATCH_CONFIG: cfg.configPath },
      timeoutMs: 120000,
    });
    const data = this._parseJsonOutput(res);
    if (res.status !== 0 || !data || data.ok !== true) {
      throw fail('ADMIN_RESET_FAILED', `تغییر رمز مدیر ناموفق بود: ${data?.error || (res.stderr || '').slice(0, 300) || 'خطای ناشناخته'}`);
    }
    return data.user || null;
  }

  _tlsSetup({ appDir, nodeExe = null, cfg, names, newCa = false }) {
    const dir = cfg.tlsDir;
    if (!dir) throw fail('BAD_TLS', 'مسیر گواهی‌ها تنظیم نشده است.');
    const args = ['--json', '--out', dir, newCa ? '--new-ca' : '--force', ...names];
    const res = this._runScript({
      appDir,
      nodeExe,
      script: path.join('server', 'scripts', 'tls-setup.mjs'),
      args,
      envExtra: { NETWATCH_CONFIG: cfg.configPath },
      timeoutMs: 180000,
    });
    const data = this._parseJsonOutput(res);
    if (res.status !== 0 || !data || data.ok !== true) {
      throw fail(
        'TLS_SETUP_FAILED',
        `ساخت گواهی HTTPS ناموفق بود: ${data?.error || (res.stderr || '').slice(0, 400) || (res.stdout || '').slice(0, 300) || 'خطای ناشناخته'}`
      );
    }
    return data;
  }

  _runBackup({ appDir, nodeExe = null, cfg }) {
    const dbFile = path.join(cfg.dataDir, 'netwatch.db');
    if (!fs.existsSync(dbFile)) return { skipped: true, dir: null };
    const script = path.join('server', 'scripts', 'db-backup.mjs');
    if (!fs.existsSync(path.join(appDir, script))) {
      throw fail('BACKUP_UNAVAILABLE', 'ابزار پشتیبان‌گیری در نصب فعلی پیدا نشد؛ بدون پشتیبان تأییدشده بروزرسانی انجام نمی‌شود.');
    }
    const res = this._runScript({
      appDir,
      nodeExe,
      script,
      envExtra: {
        NETWATCH_CONFIG: cfg.configPath,
        NETWATCH_DATA_DIR: cfg.dataDir,
        NETWATCH_DB: dbFile,
      },
      timeoutMs: 300000,
    });
    const data = this._parseJsonOutput(res);
    if (res.status !== 0 || !data || data.ok !== true || !data.dir || !fs.existsSync(data.dir)) {
      throw fail(
        'BACKUP_FAILED',
        `پشتیبان‌گیری از پایگاه‌داده ناموفق بود؛ هیچ تغییری انجام نشد. ${data?.error || (res.stderr || '').slice(0, 400) || ''}`.trim()
      );
    }
    return { skipped: false, dir: data.dir, name: data.name || path.basename(data.dir), summary: data };
  }

  _restoreBackup({ appDir, nodeExe = null, cfg, backupDir }) {
    if (!backupDir) return { skipped: true };
    const script = path.join('server', 'scripts', 'db-restore.mjs');
    if (!fs.existsSync(path.join(appDir, script))) throw fail('RESTORE_UNAVAILABLE', 'ابزار بازیابی پشتیبان پیدا نشد.');
    const res = this._runScript({
      appDir,
      nodeExe,
      script,
      args: [backupDir, '--force'],
      envExtra: {
        NETWATCH_CONFIG: cfg.configPath,
        NETWATCH_DATA_DIR: cfg.dataDir,
        NETWATCH_DB: path.join(cfg.dataDir, 'netwatch.db'),
      },
      timeoutMs: 300000,
    });
    const data = this._parseJsonOutput(res);
    if (res.status !== 0 || !data || data.ok !== true) {
      throw fail('RESTORE_FAILED', `بازیابی پشتیبان ناموفق بود: ${data?.error || (res.stderr || '').slice(0, 300) || ''}`);
    }
    return data;
  }

  /* ------------------------------------------------------------------ */
  /* اجرا، سلامت و توقف                                                 */
  /* ------------------------------------------------------------------ */

  async _defaultHealth(ctx) {
    const cfg = ctx.cfg;
    const scheme = cfg.tlsEnabled ? 'https' : 'http';
    const result = await waitForHealth({
      scheme,
      port: ctx.port || cfg.port,
      dataDir: cfg.dataDir,
      caPath: scheme === 'https' ? cfg.caPath : null,
      timeoutMs: ctx.timeoutMs || 40000,
    });
    const logDir = ctx.logDir || path.join(cfg.installDir, 'logs');
    return {
      ...result,
      scheme,
      logs: result.ok ? undefined : {
        stdout: tailFile(path.join(logDir, 'netwatch.out.log'), 2500),
        stderr: tailFile(path.join(logDir, 'netwatch.err.log'), 2500),
      },
    };
  }

  async _checkHealth(ctx) {
    this.healthCalls += 1;
    const context = { ...ctx, call: this.healthCalls };
    if (this.healthCheck) {
      const r = await this.healthCheck(context);
      if (r !== undefined && r !== null) {
        if (typeof r === 'boolean') return { ok: r };
        return { ok: Boolean(r.ok), ...r };
      }
    }
    return this._defaultHealth(context);
  }

  _spawnInstalled({ cfg, nodeExe = null, extraEnv = {} }) {
    return spawnApp({
      nodeExe: nodeExe || this._nodeFor(cfg.installDir ? path.join(cfg.installDir, 'app') : cfg.installDir),
      appDir: cfg.appDir || path.join(cfg.installDir, 'app'),
      configPath: cfg.configPath,
      logDir: path.join(cfg.installDir, 'logs'),
      extraEnv,
    });
  }

  async _startAndCheck({ cfg, stage, version, nodeExe = null, extraEnv = {}, timeoutMs = 40000 }) {
    const spawned = this._spawnInstalled({ cfg, nodeExe, extraEnv });
    let health;
    try {
      health = await this._checkHealth({
        stage,
        installDir: cfg.installDir,
        cfg,
        version,
        port: cfg.port,
        logDir: path.join(cfg.installDir, 'logs'),
        spawned,
        timeoutMs,
      });
    } catch (e) {
      health = { ok: false, error: e.message };
    }
    return { spawned, health: health.ok ? health : { ...health, ok: false } };
  }

  async _stopIfRunning({ cfg, spawned = null }) {
    const stop = await requestGracefulStop({ dataDir: cfg.dataDir, timeoutMs: 25000 });
    if (stop.stopped) return stop;
    if (stop.running) throw fail('APP_STOP_FAILED', 'برنامهٔ در حال اجرا به توقف نرم پاسخ نداد. آن را دستی متوقف کنید و دوباره تلاش کنید.');
    // شاید کنترل‌فایل نیست ولی برنامهٔ قدیمی روی پورت گوش می‌دهد
    if (await isPortListening({ host: '127.0.0.1', port: cfg.port })) {
      throw fail(
        'APP_RUNNING_STOP_MANUALLY',
        'برنامه روی پورت تنظیم‌شده در حال اجراست ولی شنوندهٔ توقف نرم ندارد. ابتدا آن را متوقف کنید (Ctrl+C یا توقف سرویس) و دوباره تلاش کنید.'
      );
    }
    if (spawned?.pid && isProcessAlive(spawned.pid)) {
      try {
        process.kill(spawned.pid);
      } catch {
        /* بی‌اثر */
      }
      await sleep(300);
    }
    return stop;
  }

  async _forceStopSpawned(spawned) {
    if (!spawned?.pid) return;
    await requestGracefulStop({ dataDir: spawned.dataDir || '', timeoutMs: 5000 }).catch(() => {});
    if (isProcessAlive(spawned.pid)) {
      try {
        process.kill(spawned.pid);
      } catch {
        /* بی‌اثر */
      }
      await sleep(200);
    }
  }

  /* ------------------------------------------------------------------ */
  /* نصب                                                                */
  /* ------------------------------------------------------------------ */

  async install(params = {}, { onEvent = null } = {}) {
    this._emit(onEvent, { type: 'job', action: 'install', params: redact({ ...params, admin: { username: params.admin?.username } }) });
    const p = params || {};
    const plan = this._validateInstallParams(p);
    const { installDir, dataDir, tlsDir, certNames, stored, resolved: cfg } = plan;
    const appDir = path.join(installDir, 'app');
    const appNew = path.join(installDir, 'app.new');
    const appPrev = path.join(installDir, 'app.previous');
    const installDirExisted = fs.existsSync(installDir);
    const dataDirExisted = fs.existsSync(dataDir);
    const tlsDirExisted = tlsDir ? fs.existsSync(tlsDir) : false;
    const dbExistedBefore = fs.existsSync(path.join(dataDir, 'netwatch.db'));
    const originalConfig = configFileExists(installDir) ? readConfigFile(installDir) : null;
    const existing = this.inspectInstallDir(installDir);
    const repair = Boolean(p.repair) && existing.installed;
    if (existing.installed && !repair) {
      throw fail('ALREADY_INSTALLED', `در این مسیر NetWatch نصب است (نسخهٔ ${existing.version || '?'}). برای بروزرسانی از حالت بروزرسانی یا برای نصب مجدد از تعمیر استفاده کنید.`);
    }
    if (existing.exists && !existing.installed && !isDirEmptyOrMissing(installDir)) {
      throw fail('INSTALL_DIR_NOT_EMPTY', `پوشهٔ نصب خالی نیست و نصب NetWatch در آن نیست: ${installDir}`);
    }
    if (!repair && dbExistedBefore && p.ackExistingData !== true) {
      throw fail('DATA_EXISTS', 'در مسیر داده یک پایگاه‌دادهٔ NetWatch وجود دارد. برای استفاده از همان داده، تأیید کنید.');
    }
    if (fs.existsSync(appNew)) removeDir(appNew);

    const certNamesForCheck = certNames;
    const created = { dirs: [], files: [] };
    let spawned = null;
    let appMovedToPrev = false;
    let mbit = null;
    try {
      mbit = verifyManifest(this.bundleDir, { requireManifest: false });
      if (!mbit.ok) throw fail('MANIFEST_INVALID', `بررسی سلامت بستهٔ نصب ناموفق بود: ${mbit.errors.slice(0, 3).join(' | ')}`);
      if (mbit.manifest) this._log(onEvent, 'manifest بستهٔ نصب تأیید شد.');

      // ۱) بررسی پورت
      this._step(onEvent, 'preflight', 'بررسی پیش‌نیازها', 'start');
      const portCheck = await checkPort({ host: plan.host, port: plan.port });
      if (!portCheck.ok) throw fail('PORT_UNAVAILABLE', portCheck.message || 'پورت انتخاب‌شده در دسترس نیست.');
      if (plan.httpPort) {
        const hc = await checkPort({ host: plan.host, port: plan.httpPort });
        if (!hc.ok) throw fail('PORT_UNAVAILABLE', `پورت ریدایرکت HTTP: ${hc.message}`);
        if (await isPortListening({ host: '127.0.0.1', port: plan.httpPort })) {
          throw fail('PORT_UNAVAILABLE', `پورت ${plan.httpPort} برای ریدایرکت HTTP در حال استفاده است.`);
        }
      }
      this._step(onEvent, 'preflight', 'بررسی پیش‌نیازها', 'done');

      // ۲) ساخت پوشه‌ها
      this._step(onEvent, 'paths', 'آماده‌سازی مسیرها', 'start', { installDir, dataDir, tlsDir });
      for (const dir of [installDir, dataDir, tlsDir, path.join(installDir, 'logs'), path.join(installDir, 'bin')]) {
        if (!dir) continue;
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
          created.dirs.push(dir);
        }
      }
      this.platform.posixLock?.([installDir, dataDir, tlsDir].filter(Boolean));
      this._step(onEvent, 'paths', 'آماده‌سازی مسیرها', 'done');

      // ۳) کپی کد برنامه در app.new
      this._step(onEvent, 'copy', 'کپی فایل‌های برنامه', 'start');
      copyDir(this.appSrc, appNew);
      if (this.copyRuntime && fs.existsSync(this.bundleNode)) {
        copyFileIfExists(this.bundleNode, path.join(appNew, 'node.exe'));
      }
      if (!fs.existsSync(path.join(appNew, 'package.json'))) throw fail('COPY_FAILED', 'کپی کد برنامه کامل نشد.');
      if (repair && fs.existsSync(appDir)) {
        if (fs.existsSync(appPrev)) removeDir(appPrev);
        fs.renameSync(appDir, appPrev);
        appMovedToPrev = true;
      }
      fs.renameSync(appNew, appDir);
      this._step(onEvent, 'copy', 'کپی فایل‌های برنامه', 'done');

      // ۴) نوشتن تنظیمات
      this._step(onEvent, 'config', 'نوشتن تنظیمات', 'start');
      const wrote = writeConfig(installDir, stored);
      created.files.push(configPathFor(installDir));
      this._step(onEvent, 'config', 'نوشتن تنظیمات', 'done');

      // ۵) گواهی HTTPS
      if (plan.useTls) {
        this._step(onEvent, 'tls', 'ساخت CA و گواهی سرور', 'start');
        this._tlsSetup({ appDir, cfg, names: certNames });
        const certCheck = this.inspectCerts(tlsDir);
        if (!certCheck.ok) throw fail('TLS_INVALID', certCheck.errors.join(' '));
        const cover = this.verifyCertsCover(tlsDir, certNamesForCheck);
        if (!cover.ok) throw fail('TLS_INVALID', cover.errors.join(' '));
        this._step(onEvent, 'tls', 'ساخت CA و گواهی سرور', 'done', {
          caFingerprint256: certCheck.summary.caFingerprint256,
          names: certCheck.summary.names,
        });
      } else {
        this._log(onEvent, 'HTTPS خاموش است؛ گواهی‌ای ساخته نشد.');
      }

      // ۶) حساب مدیر
      this._step(onEvent, 'admin', 'تنظیم حساب مدیر', 'start');
      const status = this._setupStatus({ appDir, cfg });
      let adminCreated = null;
      if (status.setupRequired) {
        if (!p.admin || !p.admin.username || !p.admin.password) {
          throw fail('ADMIN_REQUIRED', 'نام کاربری و رمز مدیر الزامی است.');
        }
        adminCreated = this._createAdmin({ appDir, cfg, admin: p.admin });
        this._step(onEvent, 'admin', 'تنظیم حساب مدیر', 'done', { username: adminCreated?.username });
      } else {
        this._step(onEvent, 'admin', 'تنظیم حساب مدیر', 'done', {
          skipped: true,
          message: 'پایگاه‌دادهٔ موجود از قبل حساب کاربری دارد؛ حساب‌ها و رمزها تغییر نکردند.',
        });
      }

      // ۷) فایروال
      let firewall = { enabled: false, ports: [] };
      if (p.firewall && !isLoopbackHost(plan.host)) {
        this._step(onEvent, 'firewall', 'تنظیم فایروال ویندوز', 'start');
        const ports = [plan.port, plan.httpPort].filter(Boolean);
        const fw = this.platform.firewallEnsure({ ports, removePorts: [] });
        if (fw?.ok) firewall = { enabled: true, ports };
        else if (fw?.skipped) this._log(onEvent, fw.warning || 'فایروال ویندوز در این سیستم اعمال نشد.', 'warn');
        else {
          this._step(onEvent, 'firewall', 'تنظیم فایروال ویندوز', 'warn', { message: fw?.error || 'تنظیم فایروال ناموفق بود.' });
          this._log(onEvent, `تنظیم فایروال ناموفق بود: ${fw?.error || 'خطای ناشناخته'}`, 'warn');
        }
        this._step(onEvent, 'firewall', 'تنظیم فایروال ویندوز', 'done', { applied: firewall.enabled });
      }

      // ۸) اعتماد CA در همین کامپیوتر
      let trust = null;
      if (plan.useTls && p.trustCa) {
        this._step(onEvent, 'trust', 'اعتماد CA در این کامپیوتر', 'start');
        trust = this.platform.trustCa(cfg.caPath, p.trustScope === 'machine' ? 'machine' : 'user');
        if (!trust.ok) {
          this._log(onEvent, `اعتماد CA انجام نشد: ${trust.error || trust.warning || 'خطای ناشناخته'}`, 'warn');
          this._step(onEvent, 'trust', 'اعتماد CA در این کامپیوتر', 'warn', { message: trust.error || trust.warning });
        } else {
          this._step(onEvent, 'trust', 'اعتماد CA در این کامپیوتر', 'done', { scope: p.trustScope === 'machine' ? 'machine' : 'user' });
        }
      }

      // ۹) محدودکردن دسترسی پوشه‌ها
      const acl = this.platform.lockAcl?.([dataDir, tlsDir].filter(Boolean));
      if (acl && !acl.ok && !acl.skipped) this._log(onEvent, `محدودکردن دسترسی پوشه‌ها: ${acl.error || acl.warning || ''}`, 'warn');

      // ۱۰) اجرا و بررسی سلامت
      this._step(onEvent, 'start', 'اجرای برنامه و بررسی سلامت', 'start');
      const started = await this._startAndCheck({ cfg, stage: 'install', version: this.version });
      spawned = started.spawned;
      if (!started.health.ok) {
        throw fail('HEALTH_FAILED', 'برنامه پس از نصب پاسخ سلامت نداد.', { health: started.health });
      }
      const urls = buildUrls({ host: plan.host, port: started.health.port || plan.port, httpPort: plan.httpPort, tls: plan.useTls });
      this._step(onEvent, 'start', 'اجرای برنامه و بررسی سلامت', 'done', { port: started.health.port || plan.port });

      // ۱۱) لانچرها و متادیتا
      this._writeLaunchers(installDir);
      const entry = {
        installDir,
        version: this.version,
        previousVersion: repair && existing.version ? existing.version : null,
        dataDir,
        tlsDir: plan.useTls ? tlsDir : '',
        host: plan.host,
        port: plan.port,
        httpPort: plan.httpPort,
        useTls: plan.useTls,
        firewall: firewall.enabled,
        firewallPorts: firewall.ports,
        installedAt: Date.now(),
        updatedAt: Date.now(),
        lastBackupDir: null,
        repair: repair || false,
      };
      this._recordInstall(entry);
      this._step(onEvent, 'finish', 'پایان نصب', 'done', { urls });
      return {
        ok: true,
        installDir,
        version: this.version,
        urls,
        port: started.health.port || plan.port,
        adminCreated,
        setupSkipped: !adminCreated,
        tls: plan.useTls ? { enabled: true, tlsDir, caPath: cfg.caPath, caFingerprint256: this.inspectCerts(tlsDir).summary.caFingerprint256 } : { enabled: false },
        firewall,
        trust,
        warnings: mbit.manifest ? [] : ['بسته manifest ندارد؛ در بستهٔ رسمی باید وجود داشته باشد.'],
      };
    } catch (e) {
      // پاک‌سازی/بازگشت نصب ناموفق
      try {
        if (spawned) await this._forceStopSpawned(spawned);
      } catch {
        /* بی‌اثر */
      }
      try {
        if (fs.existsSync(appNew)) removeDir(appNew);
        if (repair && appMovedToPrev) {
          if (fs.existsSync(appDir)) removeDir(appDir);
          if (fs.existsSync(appPrev)) fs.renameSync(appPrev, appDir);
        } else if (!repair) {
          if (fs.existsSync(appDir)) removeDir(appDir);
        }
        if (repair && originalConfig) writeJsonAtomic(configPathFor(installDir), originalConfig);
        else if (!repair && !originalConfig) fs.rmSync(configPathFor(installDir), { force: true });
        if (repair) this._writeLaunchers(installDir);
        if (!repair) this._removeRecord(installDir);
        if (!repair) {
          if (dbExistedBefore === false) {
            for (const suffix of ['netwatch.db', 'netwatch.db-wal', 'netwatch.db-shm']) {
              fs.rmSync(path.join(dataDir, suffix), { force: true });
            }
            try {
              fs.rmSync(path.join(dataDir, 'runtime'), { recursive: true, force: true });
            } catch {
              /* بی‌اثر */
            }
          }
          if (!installDirExisted && fs.existsSync(installDir)) {
            removeDir(installDir);
          } else {
            for (const name of ['bin', 'logs', 'app', 'app.new']) {
              try {
                fs.rmSync(path.join(installDir, name), { recursive: true, force: true });
              } catch {
                /* بی‌اثر */
              }
            }
            if (!dataDirExisted && isSubPath(installDir, dataDir) && fs.existsSync(dataDir)) {
              try {
                removeDir(dataDir);
              } catch {
                /* بی‌اثر */
              }
            }
            if (tlsDir && !tlsDirExisted && isSubPath(installDir, tlsDir) && fs.existsSync(tlsDir)) {
              try {
                removeDir(tlsDir);
              } catch {
                /* بی‌اثر */
              }
            }
          }
          if (dataDir && !dataDirExisted && !isSubPath(installDir, dataDir)) {
            try {
              removeDir(dataDir);
            } catch {
              /* بی‌اثر */
            }
          }
          if (tlsDir && !tlsDirExisted && !isSubPath(installDir, tlsDir)) {
            try {
              removeDir(tlsDir);
            } catch {
              /* بی‌اثر */
            }
          }
        }
      } catch (cleanupErr) {
        this._log(onEvent, `پاک‌سازی پس از خطا ناقص ماند: ${cleanupErr.message}`, 'warn');
      }
      this._step(onEvent, 'finish', 'نصب ناموفق', 'error', { message: e.message, code: e.code });
      e.detail = { ...(e.detail || {}), cleanedUp: true };
      throw e;
    }
  }

  _writeLaunchers(installDir) {
    const bin = path.join(installDir, 'bin');
    if (!fs.existsSync(bin)) fs.mkdirSync(bin, { recursive: true });
    const eol = '\r\n';
    const start = [
      '@echo off',
      'setlocal',
      'cd /d "%~dp0..\\app"',
      'set "NETWATCH_CONFIG=%~dp0..\\netwatch.config.json"',
      'set "NODE_ENV=production"',
      'echo NetWatch is starting...',
      '"%~dp0..\\app\\node.exe" server\\index.js',
      '',
    ].join(eol);
    const stop = [
      '@echo off',
      'setlocal',
      '"%~dp0..\\app\\node.exe" "%~dp0..\\app\\server\\scripts\\stop.mjs" "%~dp0..\\netwatch.config.json"',
      '',
    ].join(eol);
    const status = [
      '@echo off',
      'setlocal',
      '"%~dp0..\\app\\node.exe" -e "const fs=require(\'fs\');const c=JSON.parse(fs.readFileSync(process.argv[1],\'utf8\'));console.log((c.host===\'0.0.0.0\'?\'localhost\':c.host)+\':\'+c.port);" "%~dp0..\\netwatch.config.json"',
      '',
    ].join(eol);
    writeFileAtomic(path.join(bin, 'NetWatch.cmd'), start, 0o644);
    writeFileAtomic(path.join(bin, 'Stop-NetWatch.cmd'), stop, 0o644);
    writeFileAtomic(path.join(bin, 'Status-NetWatch.cmd'), status, 0o644);
  }

  /* ------------------------------------------------------------------ */
  /* بروزرسانی                                                          */
  /* ------------------------------------------------------------------ */

  _loadForUpdate(installDir) {
    if (configFileExists(installDir)) {
      const resolved = resolveConfig(installDir);
      if (!resolved || !isValidHost(resolved.host) || !isValidPort(resolved.port)) {
        throw fail('BAD_CONFIG', 'فایل تنظیمات نصب فعلی نامعتبر است.');
      }
      const hasApp = fs.existsSync(path.join(installDir, 'app', 'package.json'));
      const hasLegacy = fs.existsSync(path.join(installDir, 'package.json')) && fs.existsSync(path.join(installDir, 'server', 'index.js'));
      if (!hasApp && !hasLegacy) throw fail('NOT_INSTALLED', `کد NetWatch در این مسیر پیدا نشد: ${installDir}`);
      return {
        resolved,
        legacy: !hasApp && hasLegacy,
        oldAppDir: hasApp ? path.join(installDir, 'app') : installDir,
        oldVersion: hasApp ? versionOf(path.join(installDir, 'app')) : versionOf(installDir),
        hasConfig: true,
      };
    }
    // نصب قدیمی بدون فایل تنظیمات (install.cmd قبلی)
    const legacy = fs.existsSync(path.join(installDir, 'package.json')) && fs.existsSync(path.join(installDir, 'server', 'index.js'));
    if (!legacy) throw fail('NOT_INSTALLED', `نصب NetWatch در این مسیر پیدا نشد: ${installDir}`);
    const dataDir = path.join(installDir, 'data');
    const envData = String(this.env.NETWATCH_DATA_DIR || '').trim();
    const resolvedData = envData
      ? path.isAbsolute(envData)
        ? path.normalize(envData)
        : path.resolve(installDir, envData)
      : dataDir;
    const legacyTls = path.join(resolvedData, 'tls');
    const tlsDir = fs.existsSync(path.join(legacyTls, 'server.crt')) ? legacyTls : '';
    const host = isValidHost(this.env.HOST) ? String(this.env.HOST).trim() : '127.0.0.1';
    const port = isValidPort(this.env.PORT) ? Number(this.env.PORT) : this.defaultPort;
    const raw = {
      schemaVersion: 1,
      dataDir: path.relative(installDir, resolvedData).startsWith('..') ? resolvedData : path.relative(installDir, resolvedData),
      tlsDir: tlsDir ? (path.relative(installDir, tlsDir).startsWith('..') ? tlsDir : path.relative(installDir, tlsDir)) : '',
      host,
      port,
      httpPort: 0,
      adminCidrs: '',
      seedDemo: false,
    };
    const resolved = resolveConfig(installDir, raw);
    return { resolved, legacy: true, oldAppDir: installDir, oldVersion: versionOf(installDir), hasConfig: false, legacyRaw: raw };
  }

  async update({ installDir: installDirInput, ...options } = {}, { onEvent = null } = {}) {
    this._emit(onEvent, { type: 'job', action: 'update', params: redact({ installDir: installDirInput }) });
    const installDir = assertSafeDir(installDirInput, 'مسیر نصب');
    if (isSubPath(installDir, this.bundleDir) || isSubPath(this.bundleDir, installDir)) {
      throw fail('BAD_PATH', 'پوشهٔ بستهٔ جدید نباید با پوشهٔ نصب یکی یا داخل آن باشد.');
    }
    const mbit = verifyManifest(this.bundleDir, { requireManifest: false });
    if (!mbit.ok) throw fail('MANIFEST_INVALID', `بررسی سلامت بستهٔ نصب ناموفق بود: ${mbit.errors.slice(0, 3).join(' | ')}`);
    if (mbit.manifest) this._log(onEvent, 'manifest بستهٔ جدید تأیید شد.');
    const loaded = this._loadForUpdate(installDir);
    const cfg = loaded.resolved;
    const oldAppDir = loaded.oldAppDir;
    const appDir = path.join(installDir, 'app');
    const appPrev = path.join(installDir, 'app.previous');
    const appNew = path.join(installDir, 'app.new');
    if (fs.existsSync(appNew)) removeDir(appNew);

    const metaBefore = this._metaEntry(installDir);
    const originalConfigRaw = loaded.hasConfig ? readConfigFile(installDir) : null;
    this._log(onEvent, `نسخهٔ نصب‌شده: ${loaded.oldVersion || '?'} → نسخهٔ جدید: ${this.version}`);

    let backup = { skipped: true, dir: null };
    let movedApp = false;
    let createdConfig = false;
    let spawnedNew = null;
    let swapDone = false;
    let wasRunningStopped = false;

    try {
      // ۱) بررسی اجرا بودن و توقف نرم
      this._step(onEvent, 'stop', 'توقف نرم برنامهٔ در حال اجرا', 'start');
      const wasRunning = await this._stopIfRunning({ cfg });
      wasRunningStopped = Boolean(
        wasRunning?.stopped && !['no-control', 'stale-control'].includes(wasRunning?.reason)
      );
      this._step(onEvent, 'stop', 'توقف نرم برنامهٔ در حال اجرا', 'done', { wasRunning: wasRunningStopped });

      // ۲) پشتیبان تأییدشده
      this._step(onEvent, 'backup', 'پشتیبان‌گیری از پایگاه‌داده', 'start');
      backup = this._runBackup({
        appDir: oldAppDir,
        nodeExe: fs.existsSync(path.join(oldAppDir, 'node.exe')) ? path.join(oldAppDir, 'node.exe') : this.runtimeExe,
        cfg,
      });
      this._step(onEvent, 'backup', 'پشتیبان‌گیری از پایگاه‌داده', 'done', {
        skipped: backup.skipped,
        dir: backup.dir,
      });

      // ۳) کپی نسخهٔ جدید در app.new
      this._step(onEvent, 'stage', 'آماده‌سازی نسخهٔ جدید', 'start');
      copyDir(this.appSrc, appNew);
      if (this.copyRuntime && fs.existsSync(this.bundleNode)) {
        copyFileIfExists(this.bundleNode, path.join(appNew, 'node.exe'));
      }
      if (!fs.existsSync(path.join(appNew, 'package.json'))) throw fail('COPY_FAILED', 'کپی نسخهٔ جدید کامل نشد.');
      this._step(onEvent, 'stage', 'آماده‌سازی نسخهٔ جدید', 'done');

      // ۴) تعویض پوشه‌ها
      this._step(onEvent, 'swap', 'تعویض نسخهٔ برنامه', 'start');
      if (!loaded.hasConfig) {
        writeConfig(installDir, loaded.legacyRaw);
        createdConfig = true;
      }
      if (fs.existsSync(appDir)) {
        if (fs.existsSync(appPrev)) removeDir(appPrev);
        fs.renameSync(appDir, appPrev);
        movedApp = true;
      }
      fs.renameSync(appNew, appDir);
      swapDone = true;
      this._step(onEvent, 'swap', 'تعویض نسخهٔ برنامه', 'done');

      // ۵) اجرا و بررسی سلامت
      this._step(onEvent, 'health', 'اجرای نسخهٔ جدید و بررسی سلامت', 'start');
      const cfgNew = { ...cfg, appDir, configPath: configPathFor(installDir) };
      const started = await this._startAndCheck({ cfg: cfgNew, stage: 'update', version: this.version });
      spawnedNew = started.spawned;
      if (!started.health.ok) {
        throw fail('HEALTH_FAILED', 'نسخهٔ جدید پس از بروزرسانی پاسخ سلامت نداد.', { health: started.health });
      }
      this._step(onEvent, 'health', 'اجرای نسخهٔ جدید و بررسی سلامت', 'done', { port: started.health.port || cfg.port });

      const entry = {
        installDir,
        version: this.version,
        previousVersion: loaded.oldVersion,
        dataDir: cfg.dataDir,
        tlsDir: cfg.tlsDir,
        host: cfg.host,
        port: cfg.port,
        httpPort: cfg.httpPort,
        useTls: cfg.tlsEnabled,
        firewall: metaBefore?.firewall ?? false,
        firewallPorts: metaBefore?.firewallPorts ?? [],
        installedAt: metaBefore?.installedAt || Date.now(),
        updatedAt: Date.now(),
        lastBackupDir: backup.dir,
        legacy: Boolean(loaded.legacy),
      };
      this._recordInstall(entry);
      const urls = buildUrls({ host: cfg.host, port: started.health.port || cfg.port, httpPort: cfg.httpPort, tls: cfg.tlsEnabled });
      return {
        ok: true,
        installDir,
        fromVersion: loaded.oldVersion,
        toVersion: this.version,
        backupDir: backup.dir,
        urls,
        port: started.health.port || cfg.port,
        warnings: mbit.manifest ? [] : ['بسته manifest ندارد؛ در بستهٔ رسمی باید وجود داشته باشد.'],
      };
    } catch (e) {
      this._log(onEvent, `بروزرسانی ناموفق بود: ${e.message}`, 'error');
      const rollback = { attempted: swapDone || wasRunningStopped, ok: false, steps: [] };
      try {
        if (spawnedNew) await this._forceStopSpawned(spawnedNew);
        if (swapDone) {
          const st = await requestGracefulStop({ dataDir: cfg.dataDir, timeoutMs: 8000 }).catch(() => null);
          if (st) rollback.steps.push(`stop-new:${st.stopped ? 'ok' : 'skipped'}`);
          // برگرداندن کد قبلی
          if (fs.existsSync(appDir)) removeDir(appDir);
          if (movedApp && fs.existsSync(appPrev)) {
            fs.renameSync(appPrev, appDir);
            rollback.steps.push('restore-app:ok');
          } else if (loaded.legacy) {
            rollback.steps.push('restore-legacy-app:ok');
          }
          // بازیابی پایگاه‌داده در صورت شروع Migration/اجرا
          if (backup.dir) {
            try {
              this._restoreBackup({
                appDir: loaded.legacy ? installDir : appDir,
                nodeExe: fs.existsSync(path.join(oldAppDir, 'node.exe')) ? path.join(oldAppDir, 'node.exe') : this.runtimeExe,
                cfg: { ...cfg, configPath: configPathFor(installDir) },
                backupDir: backup.dir,
              });
              rollback.steps.push('restore-db:ok');
            } catch (re) {
              rollback.steps.push(`restore-db:failed:${re.message}`);
            }
          }
          if (createdConfig) {
            fs.rmSync(configPathFor(installDir), { force: true });
            rollback.steps.push('remove-config:ok');
          }
        } else if (fs.existsSync(appNew)) {
          removeDir(appNew);
        }
        if (metaBefore) this._recordInstall(metaBefore);
        else this._removeRecord(installDir);
        // اجرای دوبارهٔ نسخهٔ قبلی اگر پیش‌تر متوقف شده بود
        if (swapDone || wasRunningStopped) {
          const oldCfg = {
            ...cfg,
            appDir: loaded.legacy && !fs.existsSync(path.join(appDir, 'package.json')) ? installDir : appDir,
            configPath: configPathFor(installDir),
          };
          const legacyWithoutConfig = loaded.legacy && !fs.existsSync(configPathFor(installDir));
          const oldExtraEnv = legacyWithoutConfig
            ? {
                NETWATCH_DATA_DIR: cfg.dataDir,
                NETWATCH_DB: path.join(cfg.dataDir, 'netwatch.db'),
                HOST: cfg.host,
                PORT: String(cfg.port),
                NETWATCH_TLS_DIR: cfg.tlsDir || '',
                NETWATCH_HTTP_PORT: String(cfg.httpPort || 0),
              }
            : {};
          try {
            const oldStarted = await this._startAndCheck({
              cfg: oldCfg,
              stage: 'rollback',
              version: loaded.oldVersion || 'previous',
              extraEnv: oldExtraEnv,
            });
            rollback.oldHealth = oldStarted.health;
            rollback.steps.push(`start-old:${oldStarted.health.ok ? 'ok' : 'failed'}`);
            rollback.ok = oldStarted.health.ok;
          } catch (re) {
            rollback.steps.push(`start-old:failed:${re.message}`);
            rollback.ok = false;
          }
        } else {
          // خطا پیش از توقف/تعویض: سرویس دست‌نخورده است
          rollback.ok = true;
          rollback.steps.push('service-unchanged');
        }
      } catch (re) {
        rollback.steps.push(`rollback-error:${re.message}`);
        rollback.ok = false;
      }
      e.rollback = rollback;
      e.detail = { ...(e.detail || {}), rollback, backupDir: backup.dir };
      this._step(onEvent, 'finish', 'بروزرسانی ناموفق', 'error', { message: e.message, code: e.code, rollback });
      throw e;
    }
  }

  /** بازگشت دستی به نسخهٔ قبلی (app.previous) با پشتیبان از وضعیت فعلی. */
  async rollback({ installDir: installDirInput } = {}, { onEvent = null } = {}) {
    this._emit(onEvent, { type: 'job', action: 'rollback', params: redact({ installDir: installDirInput }) });
    const installDir = assertSafeDir(installDirInput, 'مسیر نصب');
    if (!configFileExists(installDir)) throw fail('NOT_INSTALLED', 'فایل تنظیمات نصب پیدا نشد.');
    const cfg = resolveConfig(installDir);
    const appDir = path.join(installDir, 'app');
    const appPrev = path.join(installDir, 'app.previous');
    if (!fs.existsSync(path.join(appPrev, 'package.json'))) throw fail('NO_PREVIOUS', 'نسخهٔ قبلی برای بازگشت موجود نیست.');
    const metaBefore = this._metaEntry(installDir);
    const currentVersion = versionOf(appDir);
    const previousVersion = versionOf(appPrev);
    let backup = { skipped: true };
    let spawned = null;
    let swapped = false;
    try {
      this._step(onEvent, 'stop', 'توقف برنامه', 'start');
      await this._stopIfRunning({ cfg });
      this._step(onEvent, 'stop', 'توقف برنامه', 'done');
      this._step(onEvent, 'backup', 'پشتیبان از وضعیت فعلی', 'start');
      backup = this._runBackup({ appDir, cfg });
      this._step(onEvent, 'backup', 'پشتیبان از وضعیت فعلی', 'done', { dir: backup.dir });
      const failedDir = path.join(installDir, 'app.rolledback');
      if (fs.existsSync(failedDir)) removeDir(failedDir);
      fs.renameSync(appDir, failedDir);
      fs.renameSync(appPrev, appDir);
      swapped = true;
      this._step(onEvent, 'start', 'اجرای نسخهٔ قبلی و بررسی سلامت', 'start');
      const started = await this._startAndCheck({
        cfg: { ...cfg, appDir },
        stage: 'rollback',
        version: previousVersion || 'previous',
      });
      spawned = started.spawned;
      if (!started.health.ok) throw fail('HEALTH_FAILED', 'نسخهٔ قبلی پس از بازگشت پاسخ سلامت نداد.', { health: started.health });
      removeDir(failedDir);
      this._recordInstall({
        ...(metaBefore || {}),
        installDir,
        version: previousVersion,
        previousVersion: currentVersion,
        dataDir: cfg.dataDir,
        tlsDir: cfg.tlsDir,
        host: cfg.host,
        port: cfg.port,
        httpPort: cfg.httpPort,
        useTls: cfg.tlsEnabled,
        updatedAt: Date.now(),
        lastBackupDir: backup.dir,
      });
      this._step(onEvent, 'finish', 'بازگشت انجام شد', 'done');
      return { ok: true, installDir, fromVersion: currentVersion, toVersion: previousVersion, backupDir: backup.dir };
    } catch (e) {
      if (spawned) await this._forceStopSpawned(spawned);
      if (swapped) {
        try {
          const failedDir = path.join(installDir, 'app.rolledback');
          if (fs.existsSync(appDir)) removeDir(appDir);
          if (fs.existsSync(failedDir)) fs.renameSync(failedDir, appDir);
          if (metaBefore) this._recordInstall(metaBefore);
          await this._startAndCheck({ cfg: { ...cfg, appDir }, stage: 'rollback', version: currentVersion || 'current' });
        } catch (restoreErr) {
          e.detail = { ...(e.detail || {}), restoreError: restoreErr.message };
        }
      }
      throw e;
    }
  }

  /* ------------------------------------------------------------------ */
  /* تنظیمات و تعمیر                                                    */
  /* ------------------------------------------------------------------ */

  async reconfigure({ installDir: installDirInput, changes = {} } = {}, { onEvent = null } = {}) {
    this._emit(onEvent, { type: 'job', action: 'reconfigure', params: redact({ installDir: installDirInput, changes: { ...changes, adminPassword: undefined } }) });
    const installDir = assertSafeDir(installDirInput, 'مسیر نصب');
    if (!configFileExists(installDir)) throw fail('NOT_INSTALLED', 'فایل تنظیمات نصب پیدا نشد.');
    const old = resolveConfig(installDir);
    if (!old) throw fail('NOT_INSTALLED', 'تنظیمات نصب خوانده نشد.');
    const metaBefore = this._metaEntry(installDir);
    const appDir = path.join(installDir, 'app');
    if (!fs.existsSync(path.join(appDir, 'package.json'))) throw fail('NOT_INSTALLED', 'کد برنامه در این نصب پیدا نشد.');
    const oldConfigRaw = readConfigFile(installDir);
    const oldDataDir = old.dataDir;

    const host = changes.host !== undefined ? String(changes.host).trim() : old.host;
    const port = changes.port !== undefined ? Number(changes.port) : old.port;
    const httpPort = changes.httpPort !== undefined ? Number(changes.httpPort ?? 0) : old.httpPort;
    const adminCidrs = changes.adminCidrs !== undefined ? String(changes.adminCidrs || '').trim() : old.adminCidrs;
    const useTls = changes.useTls !== undefined ? changes.useTls !== false : old.tlsEnabled;
    const newDataDir = changes.dataDir ? assertSafeDir(changes.dataDir, 'مسیر داده') : old.dataDir;
    let newTlsDir = old.tlsDir;
    if (useTls) {
      newTlsDir = changes.tlsDir ? assertSafeDir(changes.tlsDir, 'مسیر گواهی‌ها') : old.tlsDir || path.join(installDir, 'certs');
    } else {
      newTlsDir = '';
    }
    if (!isValidHost(host)) throw fail('BAD_CONFIG', 'آدرس شنود نامعتبر است.');
    if (!isValidPort(port)) throw fail('BAD_CONFIG', 'پورت نامعتبر است.');
    if (!isValidPort(httpPort, { allowZero: true })) throw fail('BAD_CONFIG', 'پورت ریدایرکت HTTP نامعتبر است.');
    if (httpPort && httpPort === port) throw fail('BAD_CONFIG', 'پورت اصلی و پورت ریدایرکت HTTP نباید یکی باشند.');
    if (newDataDir === installDir || isSubPath(appDir, newDataDir) || isSubPath(newDataDir, installDir)) {
      throw fail('BAD_CONFIG', 'مسیر داده نامعتبر است.');
    }
    if (newDataDir !== oldDataDir && fs.existsSync(path.join(newDataDir, 'netwatch.db'))) {
      throw fail('DATA_EXISTS', 'در مسیر دادهٔ جدید از قبل پایگاه‌دادهٔ NetWatch وجود دارد.');
    }
    if (useTls) {
      if (newTlsDir === installDir || isSubPath(appDir, newTlsDir) || isSubPath(newTlsDir, installDir)) {
        throw fail('BAD_CONFIG', 'مسیر گواهی‌ها نامعتبر است.');
      }
      if (isSubPath(newTlsDir, newDataDir) || isSubPath(newDataDir, newTlsDir)) {
        throw fail('BAD_CONFIG', 'مسیر داده و گواهی‌ها نباید داخل هم باشند.');
      }
    }
    const stored = buildStoredConfig(installDir, {
      dataDir: newDataDir,
      tlsDir: newTlsDir,
      host,
      port,
      httpPort,
      adminCidrs,
      seedDemo: old.seedDemo,
      passwordMinLength: old.passwordMinLength,
      passwordRequireComplexity: old.passwordRequireComplexity,
    });
    const cfg = resolveConfig(installDir, stored);
    const hostChanged = host !== old.host;
    const portChanged = port !== old.port;
    const httpPortChanged = httpPort !== old.httpPort;
    const dataChanged = cfg.dataDir !== old.dataDir;
    const tlsEnabledChanged = cfg.tlsEnabled !== old.tlsEnabled;
    const tlsDirChanged = cfg.tlsDir !== old.tlsDir;
    const tlsRegenRequested = Boolean(changes.renewTls || changes.newCa || changes.tlsNames !== undefined || hostChanged);
    const tlsChanged = tlsEnabledChanged || tlsDirChanged || (cfg.tlsEnabled && tlsRegenRequested);
    const extraCertNames = changes.tlsNames !== undefined ? changes.tlsNames || [] : [];
    validateExtraNames(extraCertNames);
    const certNames = cfg.tlsEnabled ? certificateNames({ host, extra: extraCertNames, lan: listLanAddresses() }) : [];

    if (portChanged || (hostChanged && port === old.port)) {
      if (portChanged) {
        const pc = await checkPort({ host, port });
        if (!pc.ok) throw fail('PORT_UNAVAILABLE', pc.message);
      }
    }
    if (httpPortChanged && httpPort) {
      const pc = await checkPort({ host, port: httpPort });
      if (!pc.ok) throw fail('PORT_UNAVAILABLE', `پورت ریدایرکت HTTP: ${pc.message}`);
    }

    let spawned = null;
    let copiedData = false;
    let configWritten = false;
    let stoppedWasRunning = false;
    const newDataDirExisted = fs.existsSync(cfg.dataDir);
    const oldFirewall = metaBefore?.firewall ?? false;
    const oldFwPorts = metaBefore?.firewallPorts || [];
    try {
      this._step(onEvent, 'stop', 'توقف نرم برنامه', 'start');
      const stop = await this._stopIfRunning({ cfg: old });
      stoppedWasRunning = Boolean(stop.stopped && !['no-control', 'stale-control'].includes(stop.reason));
      this._step(onEvent, 'stop', 'توقف نرم برنامه', 'done', { wasRunning: stoppedWasRunning });

      // جابه‌جایی داده
      if (dataChanged) {
        this._step(onEvent, 'data', 'انتقال پوشهٔ داده', 'start', { from: old.dataDir, to: cfg.dataDir });
        if (fs.existsSync(cfg.dataDir) && !isDirEmptyOrMissing(cfg.dataDir)) {
          throw fail('DATA_DIR_NOT_EMPTY', `پوشهٔ دادهٔ جدید خالی نیست: ${cfg.dataDir}`);
        }
        fs.mkdirSync(cfg.dataDir, { recursive: true, mode: 0o700 });
        const oldRuntime = path.join(old.dataDir, 'runtime');
        if (fs.existsSync(old.dataDir)) {
          fs.cpSync(old.dataDir, cfg.dataDir, {
            recursive: true,
            filter: (src) => path.resolve(src) !== path.resolve(oldRuntime) && !isSubPath(oldRuntime, src),
          });
        }
        const oldDb = path.join(old.dataDir, 'netwatch.db');
        if (fs.existsSync(oldDb)) {
          const newDb = path.join(cfg.dataDir, 'netwatch.db');
          if (!fs.existsSync(newDb) || sha256(fs.readFileSync(oldDb)) !== sha256(fs.readFileSync(newDb))) {
            throw fail('DATA_COPY_FAILED', 'بررسی سلامت پایگاه‌داده پس از کپی ناموفق بود.');
          }
        }
        copiedData = true;
        this._step(onEvent, 'data', 'انتقال پوشهٔ داده', 'done', { oldDataDir: old.dataDir });
      }

      // گواهی‌ها
      if (tlsChanged) {
        this._step(onEvent, 'tls', cfg.tlsEnabled ? 'به‌روزرسانی گواهی HTTPS' : 'خاموش‌کردن HTTPS', 'start');
        if (cfg.tlsEnabled) {
          const meta = this._tlsSetup({ appDir, cfg, names: certNames, newCa: Boolean(changes.newCa) });
          const certCheck = this.inspectCerts(cfg.tlsDir);
          if (!certCheck.ok) throw fail('TLS_INVALID', certCheck.errors.join(' '));
          const cover = this.verifyCertsCover(cfg.tlsDir, certNames);
          if (!cover.ok) throw fail('TLS_INVALID', cover.errors.join(' '));
          this._step(onEvent, 'tls', 'به‌روزرسانی گواهی HTTPS', 'done', { reusedCa: meta.reusedCa, names: certCheck.summary.names });
        } else {
          this._step(onEvent, 'tls', 'خاموش‌کردن HTTPS', 'done');
        }
      }

      this._step(onEvent, 'config', 'ذخیرهٔ تنظیمات', 'start');
      writeConfig(installDir, stored);
      configWritten = true;
      this._step(onEvent, 'config', 'ذخیرهٔ تنظیمات', 'done');

      // فایروال
      let firewall = { enabled: oldFirewall, ports: oldFwPorts };
      const wantFirewall = changes.firewall !== undefined ? Boolean(changes.firewall) : oldFirewall;
      const shouldFirewall = wantFirewall && !isLoopbackHost(host);
      const desiredPorts = shouldFirewall ? [port, httpPort].filter(Boolean) : [];
      const firewallInputChanged = changes.firewall !== undefined || hostChanged || portChanged || httpPortChanged;
      if (firewallInputChanged && (oldFirewall || shouldFirewall)) {
        this._step(onEvent, 'firewall', 'به‌روزرسانی فایروال', 'start');
        const res = this.platform.firewallEnsure({ ports: desiredPorts, removePorts: oldFwPorts });
        if (res?.ok) firewall = { enabled: shouldFirewall, ports: desiredPorts };
        else if (res?.skipped) {
          firewall = { enabled: shouldFirewall, ports: desiredPorts };
          this._log(onEvent, res.warning || 'فایروال در این سیستم اعمال نشد.', 'warn');
        } else {
          throw fail('FIREWALL_FAILED', res?.error || 'به‌روزرسانی فایروال ناموفق بود.');
        }
        this._step(onEvent, 'firewall', 'به‌روزرسانی فایروال', 'done', { applied: firewall.enabled });
      }

      // اعتماد/حذف اعتماد CA
      let trust = null;
      if (changes.trustCa && cfg.tlsEnabled) {
        this._step(onEvent, 'trust', 'اعتماد CA در این کامپیوتر', 'start');
        trust = this.platform.trustCa(cfg.caPath, changes.trustCa === 'machine' ? 'machine' : 'user');
        this._step(onEvent, 'trust', 'اعتماد CA در این کامپیوتر', trust.ok ? 'done' : 'warn', {
          message: trust.ok ? undefined : trust.error || trust.warning,
        });
      }
      if (changes.removeTrustCa) {
        const scope = changes.removeTrustCa === 'machine' ? 'machine' : 'user';
        this._step(onEvent, 'trust', 'حذف CA از مخزن اعتماد', 'start');
        const caForRemove = old.caPath || cfg.caPath;
        trust = caForRemove ? this.platform.untrustCa(caForRemove, scope) : { ok: false, error: 'فایل CA پیدا نشد.' };
        this._step(onEvent, 'trust', 'حذف CA از مخزن اعتماد', trust.ok ? 'done' : 'warn', {
          message: trust.ok ? undefined : trust.error || trust.warning,
        });
      }

      // رمز مدیر
      if (changes.adminPassword) {
        this._step(onEvent, 'admin', 'تغییر رمز مدیر', 'start');
        this._resetAdmin({
          appDir,
          cfg,
          username: changes.adminUsername || 'admin',
          password: changes.adminPassword,
        });
        this._step(onEvent, 'admin', 'تغییر رمز مدیر', 'done');
      }

      // اجرای برنامه
      this._step(onEvent, 'start', 'اجرای برنامه و بررسی سلامت', 'start');
      const started = await this._startAndCheck({ cfg: { ...cfg, appDir }, stage: 'reconfigure', version: versionOf(appDir) || this.version });
      spawned = started.spawned;
      if (!started.health.ok) throw fail('HEALTH_FAILED', 'برنامه پس از تغییر تنظیمات پاسخ سلامت نداد.', { health: started.health });
      this._step(onEvent, 'start', 'اجرای برنامه و بررسی سلامت', 'done', { port: started.health.port || port });

      this._recordInstall({
        ...(metaBefore || {}),
        installDir,
        version: versionOf(appDir) || this.version,
        previousVersion: metaBefore?.previousVersion ?? null,
        dataDir: cfg.dataDir,
        tlsDir: cfg.tlsDir,
        host,
        port,
        httpPort,
        useTls: cfg.tlsEnabled,
        firewall: firewall.enabled,
        firewallPorts: firewall.ports,
        updatedAt: Date.now(),
        installedAt: metaBefore?.installedAt || Date.now(),
        lastBackupDir: metaBefore?.lastBackupDir ?? null,
      });
      const urls = buildUrls({ host, port: started.health.port || port, httpPort, tls: cfg.tlsEnabled });
      return {
        ok: true,
        installDir,
        config: { dataDir: cfg.dataDir, tlsDir: cfg.tlsDir, host, port, httpPort, adminCidrs, useTls: cfg.tlsEnabled },
        urls,
        port: started.health.port || port,
        trust,
        oldDataDir: copiedData ? old.dataDir : null,
        caFingerprint256: cfg.tlsEnabled ? this.inspectCerts(cfg.tlsDir).summary.caFingerprint256 : null,
      };
    } catch (e) {
      try {
        if (spawned) await this._forceStopSpawned(spawned);
        if (configWritten || dataChanged || tlsChanged || changes.adminPassword) {
          writeJsonAtomic(configPathFor(installDir), oldConfigRaw);
          if (metaBefore) this._recordInstall(metaBefore);
          if (copiedData && cfg.dataDir !== old.dataDir && !newDataDirExisted && fs.existsSync(cfg.dataDir)) {
            removeDir(cfg.dataDir);
          }
          // تلاش برای اجرای دوباره با تنظیمات قبلی
          if (stoppedWasRunning || spawned) {
            try {
              const oldStarted = await this._startAndCheck({
                cfg: { ...old, appDir },
                stage: 'rollback',
                version: versionOf(appDir) || this.version,
              });
              e.restartedOld = oldStarted.health.ok;
            } catch {
              /* گزارش پایین‌تر */
            }
          }
        }
      } catch (restoreErr) {
        e.detail = { ...(e.detail || {}), restoreError: restoreErr.message };
      }
      this._step(onEvent, 'finish', 'تغییر تنظیمات ناموفق', 'error', { message: e.message, code: e.code });
      throw e;
    }
  }

  async resetAdminPassword({ installDir: installDirInput, username = 'admin', password } = {}, { onEvent = null } = {}) {
    const installDir = assertSafeDir(installDirInput, 'مسیر نصب');
    if (!configFileExists(installDir)) throw fail('NOT_INSTALLED', 'فایل تنظیمات نصب پیدا نشد.');
    if (!password) throw fail('BAD_INPUT', 'رمز عبور جدید الزامی است.');
    const cfg = resolveConfig(installDir);
    const appDir = path.join(installDir, 'app');
    if (!fs.existsSync(path.join(appDir, 'package.json'))) throw fail('NOT_INSTALLED', 'کد برنامه در این نصب پیدا نشد.');
    let spawned = null;
    try {
      this._step(onEvent, 'stop', 'توقف نرم برنامه', 'start');
      await this._stopIfRunning({ cfg });
      this._step(onEvent, 'stop', 'توقف نرم برنامه', 'done');
      this._step(onEvent, 'admin', 'تغییر رمز مدیر', 'start');
      const user = this._resetAdmin({ appDir, cfg, username, password });
      this._step(onEvent, 'admin', 'تغییر رمز مدیر', 'done');
      this._step(onEvent, 'start', 'اجرای برنامه و بررسی سلامت', 'start');
      const started = await this._startAndCheck({ cfg: { ...cfg, appDir }, stage: 'reconfigure', version: versionOf(appDir) || this.version });
      spawned = started.spawned;
      if (!started.health.ok) throw fail('HEALTH_FAILED', 'برنامه پس از تغییر رمز پاسخ سلامت نداد.');
      this._step(onEvent, 'start', 'اجرای برنامه و بررسی سلامت', 'done');
      return { ok: true, user };
    } catch (e) {
      if (spawned) await this._forceStopSpawned(spawned);
      throw e;
    }
  }

  /* ------------------------------------------------------------------ */
  /* حذف                                                                */
  /* ------------------------------------------------------------------ */

  async uninstall(
    { installDir: installDirInput, removeData = false, confirm = false, confirmRemoveData = false } = {},
    { onEvent = null } = {}
  ) {
    this._emit(onEvent, { type: 'job', action: 'uninstall', params: redact({ installDir: installDirInput, removeData }) });
    if (!confirm) throw fail('CONFIRM_REQUIRED', 'برای حذف، تأیید لازم است.');
    if (removeData && !confirmRemoveData) throw fail('CONFIRM_REQUIRED', 'برای حذف داده‌ها تأیید جداگانه لازم است.');
    const installDir = assertSafeDir(installDirInput, 'مسیر نصب');
    const meta = this._metaEntry(installDir);
    const cfg = configFileExists(installDir) ? resolveConfig(installDir) : null;
    const appDir = path.join(installDir, 'app');
    if (!cfg && !meta && !fs.existsSync(appDir)) throw fail('NOT_INSTALLED', 'نصب NetWatch در این مسیر پیدا نشد.');
    const dataDir = cfg?.dataDir || meta?.dataDir || null;
    const tlsDir = cfg?.tlsDir || meta?.tlsDir || null;
    const ports = meta?.firewallPorts?.length ? meta.firewallPorts : cfg ? [cfg.port, cfg.httpPort].filter(Boolean) : [];

    let spawned = null;
    if (cfg) {
      this._step(onEvent, 'stop', 'توقف برنامه', 'start');
      await this._stopIfRunning({ cfg });
      this._step(onEvent, 'stop', 'توقف برنامه', 'done');
    }
    let firewallResult = null;
    if (ports.length) {
      this._step(onEvent, 'firewall', 'حذف قاعدهٔ فایروال', 'start');
      firewallResult = this.platform.firewallRemove(ports);
      this._step(onEvent, 'firewall', 'حذف قاعدهٔ فایروال', firewallResult.ok || firewallResult.skipped ? 'done' : 'warn', {
        message: firewallResult.ok || firewallResult.skipped ? undefined : firewallResult.error,
      });
    }
    // حذف فایل‌های برنامه (داده بر اساس انتخاب کاربر)
    for (const name of ['app', 'app.previous', 'app.new', 'app.rolledback', 'bin', 'logs']) {
      const target = path.join(installDir, name);
      if (fs.existsSync(target)) {
        this._step(onEvent, 'files', `حذف ${name}`, 'start');
        removeDir(target);
        this._step(onEvent, 'files', `حذف ${name}`, 'done');
      }
    }
    fs.rmSync(configPathFor(installDir), { force: true });
    let removedData = false;
    let removedTls = false;
    if (removeData) {
      if (dataDir && dataDir !== installDir && fs.existsSync(dataDir)) {
        removeDir(dataDir);
        removedData = true;
      }
      if (tlsDir && tlsDir !== installDir && tlsDir !== dataDir && fs.existsSync(tlsDir)) {
        removeDir(tlsDir);
        removedTls = true;
      }
    }
    const installInsideData = dataDir && isSubPath(dataDir, installDir);
    const installInsideTls = tlsDir && isSubPath(tlsDir, installDir);
    if (fs.existsSync(installDir)) {
      const remaining = fs.readdirSync(installDir);
      if (remaining.length === 0 || (removeData && !installInsideData && !installInsideTls)) {
        removeDir(installDir);
      } else if (removeData && installInsideData && installInsideTls) {
        if (fs.existsSync(installDir)) removeDir(installDir);
      }
    }
    this._removeRecord(installDir);
    return {
      ok: true,
      installDir,
      keptData: !removeData,
      removedData,
      removedTls,
      dataDir: removeData ? null : dataDir,
      tlsDir: removeData ? null : tlsDir,
      firewall: firewallResult,
      warnings: spawned ? [] : undefined,
    };
  }
}

export default { InstallerEngine };

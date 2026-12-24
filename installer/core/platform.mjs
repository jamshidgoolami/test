/**
 * لایهٔ ویندوز: فایروال، اعتماد CA، ACL و دسترسی مدیر.
 * همهٔ توابع خالص ساخت دستور جدا هستند تا روی مک/لینوکس هم تست شوند.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function firewallRuleName(port) {
  return `NetWatch TCP ${Number(port)}`;
}

/** دستورهای خالص فایروال برای فایروال ویندوز (بدون اجرا). */
export function buildFirewallOps({ ports = [], removePorts = [], profiles = 'Private,Domain', remote = 'LocalSubnet' } = {}) {
  const ops = [];
  for (const p of removePorts) ops.push({ type: 'firewall-remove', name: firewallRuleName(p) });
  for (const p of ports) {
    if (!p) continue;
    ops.push({ type: 'firewall-add', name: firewallRuleName(p), port: Number(p), profiles, remote });
  }
  return ops;
}

export function certThumbprintSha1(caPath) {
  const x = new crypto.X509Certificate(fs.readFileSync(caPath));
  return x.fingerprint.replace(/:/g, '').toUpperCase();
}

export function createPlatform({
  platform = process.platform,
  installerDir = path.resolve(HERE, '..'),
  env = process.env,
  run = spawnSync,
  allowElevation = true,
  isAdminOverride = null,
} = {}) {
  const isWindows = platform === 'win32';
  const ps1 = path.join(installerDir, 'win', 'apply-ops.ps1');

  function isAdmin() {
    if (isAdminOverride !== null) return Boolean(isAdminOverride);
    if (!isWindows) {
      try {
        return typeof process.getuid === 'function' && process.getuid() === 0;
      } catch {
        return false;
      }
    }
    try {
      const r = run('net.exe', ['session'], { windowsHide: true, encoding: 'utf8' });
      return r.status === 0;
    } catch {
      return false;
    }
  }

  function metadataDir() {
    if (isWindows) return path.join(env.ProgramData || 'C:\\ProgramData', 'NetWatch');
    return path.join(os.homedir(), '.netwatch-installer');
  }

  function quotePs(s) {
    return `'${String(s).replace(/'/g, "''")}'`;
  }

  function runOps(ops, { elevated = false } = {}) {
    if (!isWindows) return { ok: false, skipped: true, warning: 'این عملیات فقط روی ویندوز اعمال می‌شود.' };
    if (!ops.length) return { ok: true };
    const tmp = path.join(os.tmpdir(), `netwatch-ops-${process.pid}-${Date.now()}.json`);
    try {
      fs.writeFileSync(tmp, JSON.stringify(ops), { encoding: 'utf8', mode: 0o600 });
      let res;
      if (elevated && !isAdmin()) {
        if (!allowElevation) {
          return { ok: false, code: 'NEEDS_ADMIN', error: 'این کار به دسترسی مدیر نیاز دارد.' };
        }
        const argList = `@('-NoProfile','-ExecutionPolicy','Bypass','-File',${quotePs(ps1)},'-OpsFile',${quotePs(tmp)})`;
        const script = `$p = Start-Process -FilePath 'powershell.exe' -ArgumentList ${argList} -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
        res = run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
          encoding: 'utf8',
          windowsHide: true,
        });
        if (res.error || res.status !== 0) {
          return {
            ok: false,
            code: 'ELEVATION_FAILED',
            error: 'اجرای عملیات با دسترسی مدیر ناموفق بود یا پنجرهٔ UAC لغو شد.',
            detail: `${res.stderr || ''}${res.stdout || ''}`.trim().slice(0, 1000),
          };
        }
        return { ok: true, elevated: true };
      }
      res = run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-OpsFile', tmp], {
        encoding: 'utf8',
        windowsHide: true,
      });
      if (res.error || res.status !== 0) {
        return {
          ok: false,
          code: 'OPS_FAILED',
          error: `اجرای عملیات ویندوز ناموفق بود: ${res.error?.message || `کد ${res.status}`}`,
          detail: `${res.stderr || ''}${res.stdout || ''}`.trim().slice(0, 1000),
        };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* بی‌اثر */
      }
    }
  }

  function firewallEnsure({ ports = [], removePorts = [] } = {}) {
    const ops = buildFirewallOps({ ports: ports.filter(Boolean), removePorts: removePorts.filter(Boolean) });
    if (!ops.length) return { ok: true, skipped: true };
    return runOps(ops, { elevated: true });
  }

  function firewallRemove(ports = []) {
    const ops = buildFirewallOps({ ports: [], removePorts: ports.filter(Boolean) });
    if (!ops.length) return { ok: true, skipped: true };
    return runOps(ops, { elevated: true });
  }

  function trustCa(caPath, scope = 'user') {
    if (!isWindows) return { ok: false, skipped: true, warning: 'اعتماد CA در مخزن گواهی ویندوز فقط روی ویندوز انجام می‌شود.' };
    if (!fs.existsSync(caPath)) return { ok: false, error: `فایل CA پیدا نشد: ${caPath}` };
    if (scope === 'machine') {
      return runOps([{ type: 'trust-add-machine', path: path.resolve(caPath) }], { elevated: true });
    }
    const res = run('certutil.exe', ['-user', '-addstore', '-f', 'Root', path.resolve(caPath)], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return res.status === 0
      ? { ok: true, scope: 'user' }
      : { ok: false, error: 'افزودن CA به مخزن کاربر ناموفق بود.', detail: `${res.stderr || res.stdout || ''}`.trim().slice(0, 500) };
  }

  function untrustCa(caPath, scope = 'user') {
    if (!isWindows) return { ok: false, skipped: true };
    if (!fs.existsSync(caPath)) return { ok: false, error: `فایل CA پیدا نشد: ${caPath}` };
    let thumb;
    try {
      thumb = certThumbprintSha1(caPath);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    if (scope === 'machine') return runOps([{ type: 'trust-remove-machine', thumbprint: thumb }], { elevated: true });
    const res = run('certutil.exe', ['-user', '-delstore', 'Root', thumb], { encoding: 'utf8', windowsHide: true });
    return res.status === 0 ? { ok: true, scope: 'user' } : { ok: false, error: 'حذف CA از مخزن کاربر ناموفق بود.' };
  }

  function trustStatus(caPath, scope = 'user') {
    if (!isWindows) return null;
    if (!fs.existsSync(caPath)) return false;
    let thumb;
    try {
      thumb = certThumbprintSha1(caPath);
    } catch {
      return false;
    }
    const args = scope === 'machine' ? ['-store', 'Root', thumb] : ['-user', '-store', 'Root', thumb];
    const res = run('certutil.exe', args, { encoding: 'utf8', windowsHide: true });
    return res.status === 0;
  }

  function lockAcl(paths = []) {
    if (!isWindows) return { ok: true, skipped: true };
    const list = (Array.isArray(paths) ? paths : [paths]).filter(Boolean).map((p) => ({ type: 'acl-lock', path: path.resolve(p) }));
    if (!list.length) return { ok: true, skipped: true };
    return runOps(list, { elevated: false });
  }

  function posixLock(paths = []) {
    if (isWindows) return;
    for (const p of paths) {
      try {
        fs.chmodSync(p, fs.statSync(p).isDirectory() ? 0o700 : 0o600);
      } catch {
        /* بی‌اثر */
      }
    }
  }

  return {
    isWindows,
    platform,
    isAdmin,
    metadataDir,
    runOps,
    firewallEnsure,
    firewallRemove,
    trustCa,
    untrustCa,
    trustStatus,
    lockAcl,
    posixLock,
    applyOpsFile: ps1,
  };
}

export default { createPlatform };

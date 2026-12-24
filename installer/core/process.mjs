/** اجرای برنامه، توقف نرم و بررسی سلامت */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { sleep } from './util.mjs';

export function controlFileFor(dataDir) {
  return path.join(path.resolve(dataDir), 'runtime', 'control.json');
}

export function readControlInfo(dataDir) {
  try {
    const info = JSON.parse(fs.readFileSync(controlFileFor(dataDir), 'utf8'));
    return info && info.pid && info.port && info.token ? info : null;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  if (n === process.pid) return true;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
}

/**
 * درخواست توقف نرم از شنوندهٔ کنترل loopback.
 * @returns {Promise<{stopped:boolean, running:boolean, reason?:string, pid?:number}>}
 */
export async function requestGracefulStop({ dataDir, timeoutMs = 20000 } = {}) {
  const info = readControlInfo(dataDir);
  if (!info) return { stopped: false, running: false, reason: 'no-control' };
  if (!isProcessAlive(info.pid)) {
    try {
      fs.rmSync(controlFileFor(dataDir), { force: true });
    } catch {
      /* بی‌اثر */
    }
    return { stopped: true, running: false, reason: 'stale-control', pid: info.pid };
  }
  let accepted = false;
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/stop`, {
      method: 'POST',
      headers: { 'x-netwatch-control': String(info.token), 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'installer' }),
      signal: AbortSignal.timeout(5000),
    });
    accepted = res.status === 202;
    await res.arrayBuffer().catch(() => {});
  } catch {
    accepted = false;
  }
  if (!accepted) return { stopped: false, running: true, reason: 'request-failed', pid: info.pid };
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(info.pid)) return { stopped: true, running: false, pid: info.pid };
    await sleep(120);
  }
  return { stopped: false, running: true, reason: 'timeout', pid: info.pid, accepted };
}

const ENV_KEEP = [
  'PATH',
  'Path',
  'HOME',
  'USERPROFILE',
  'SystemRoot',
  'windir',
  'TEMP',
  'TMP',
  'COMSPEC',
  'PATHEXT',
  'LANG',
  'LC_ALL',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'HOMEDRIVE',
  'HOMEPATH',
  'USERNAME',
  'USERDOMAIN',
  'OS',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
];

/** محیط تمیز برای اجرای برنامه (متغیرهای HOST/PORT/NETWATCH_* ارثی حذف می‌شوند). */
export function buildCleanEnv(extra = {}) {
  const env = {};
  for (const key of ENV_KEEP) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null) delete env[k];
    else env[k] = String(v);
  }
  return env;
}

/**
 * اجرای برنامه به‌صورت جدا (بعد از بسته‌شدن نصب‌کننده هم زنده می‌ماند).
 * خروجی‌ها در logs/netwatch.out.log و logs/netwatch.err.log ذخیره می‌شوند.
 */
export function spawnApp({ nodeExe, appDir, configPath, logDir, extraEnv = {} }) {
  fs.mkdirSync(logDir, { recursive: true });
  const outLog = path.join(logDir, 'netwatch.out.log');
  const errLog = path.join(logDir, 'netwatch.err.log');
  const outFd = fs.openSync(outLog, 'a');
  const errFd = fs.openSync(errLog, 'a');
  const env = buildCleanEnv({
    NODE_ENV: 'production',
    NETWATCH_CONFIG: configPath,
    ...extraEnv,
  });
  let child;
  try {
    child = spawn(nodeExe, ['server/index.js'], {
      cwd: appDir,
      env,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', outFd, errFd],
    });
  } finally {
    try {
      fs.closeSync(outFd);
    } catch {
      /* بی‌اثر */
    }
    try {
      fs.closeSync(errFd);
    } catch {
      /* بی‌اثر */
    }
  }
  let exitInfo = null;
  child.once('exit', (code, signal) => {
    exitInfo = { code, signal };
  });
  child.once('error', (e) => {
    exitInfo = { error: e.message };
  });
  child.unref();
  return { pid: child.pid, child, outLog, errLog, getExit: () => exitInfo };
}

export function tailFile(file, maxBytes = 4000) {
  try {
    const st = fs.statSync(file);
    const start = Math.max(0, st.size - maxBytes);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch {
    return '';
  }
}

function fetchHealth({ scheme, port, ca }) {
  return new Promise((resolve) => {
    const mod = scheme === 'https' ? https : http;
    const req = mod.request(
      {
        host: '127.0.0.1',
        port,
        path: '/health',
        method: 'GET',
        timeout: 1500,
        ...(scheme === 'https' ? { ca, rejectUnauthorized: true } : {}),
        headers: { accept: 'application/json', host: `127.0.0.1:${port}` },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (body += d));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(body);
          } catch {
            /* پاسخ غیر JSON */
          }
          resolve({ ok: res.statusCode === 200 && json?.ok === true, status: res.statusCode, json, tls: scheme === 'https' });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, error: 'timeout' });
    });
    req.on('error', (e) => resolve({ ok: false, status: 0, error: e.code || e.message }));
    req.end();
  });
}

/**
 * انتظار برای آماده‌شدن `/health` با تأیید TLS از طریق ca.crt.
 * اگر برنامه پورت پشتیبان گرفته باشد، از control.json پورت واقعی خوانده می‌شود.
 */
export async function waitForHealth({
  scheme = 'http',
  port,
  dataDir,
  caPath = null,
  timeoutMs = 40000,
  intervalMs = 250,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let ca = null;
  if (scheme === 'https' && caPath) {
    try {
      ca = fs.readFileSync(caPath);
    } catch {
      return { ok: false, error: `فایل CA خوانده نشد: ${caPath}` };
    }
  }
  let last = { ok: false, error: 'not-started' };
  let effectivePort = Number(port);
  while (Date.now() < deadline) {
    if (dataDir) {
      const info = readControlInfo(dataDir);
      if (info) {
        if (isProcessAlive(info.pid)) effectivePort = Number(info.appPort || info.port) || effectivePort;
        else {
          try {
            fs.rmSync(controlFileFor(dataDir), { force: true });
          } catch {
            /* بی‌اثر */
          }
        }
      }
    }
    last = await fetchHealth({ scheme, port: effectivePort, ca });
    if (last.ok) return { ...last, port: effectivePort };
    await sleep(intervalMs);
  }
  return { ...last, ok: false, port: effectivePort, error: last.error || 'health-timeout' };
}

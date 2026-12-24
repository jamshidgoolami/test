/**
 * NetWatch — سرور محلی ویزارد نصب/برودرسانی
 * ----------------------------------------------------------------
 * فقط روی 127.0.0.1 گوش می‌دهد، همهٔ APIها با توکن یک‌بارمصرف محافظت
 * می‌شوند و هر درخواست POST باید هدر توکن و Origin درست داشته باشد.
 * اجرای کارها فقط از طریق InstallerEngine انجام می‌شود.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { InstallerEngine } from '../core/engine.mjs';
import { checkPort, findFreePort } from '../core/ports.mjs';
import { createPlatform } from '../core/platform.mjs';
import { redact, sleep } from '../core/util.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(HERE, '..', 'ui');
const MAX_BODY = 256 * 1024;

const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  if (x.length !== y.length || x.length === 0) return false;
  return crypto.timingSafeEqual(x, y);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('حجم درخواست بیش از حد مجاز است.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('body must be an object');
        resolve(data);
      } catch (e) {
        reject(Object.assign(new Error(`بدنهٔ JSON نامعتبر است: ${e.message}`), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
}

function writeJobLog(engine, job, logFile) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const lines = job.events.map((ev) => {
      const ts = new Date(ev.ts || Date.now()).toISOString();
      if (ev.type === 'step') return `[${ts}] [${ev.status}] ${ev.key}: ${ev.label}${ev.message ? ` - ${ev.message}` : ''}`;
      if (ev.type === 'job') return `[${ts}] [job] ${ev.action}`;
      return `[${ts}] [${ev.level || 'info'}] ${ev.message || JSON.stringify(redact(ev))}`;
    });
    lines.push(`[${new Date().toISOString()}] [result] ${job.status}${job.error ? ` - ${job.error.message}` : ''}`);
    fs.writeFileSync(logFile, `${lines.join('\n')}\n`, 'utf8');
  } catch {
    /* نوشتن لاگ نباید نتیجهٔ کار را عوض کند */
  }
}

const JOB_TYPES = new Set(['install', 'update', 'rollback', 'reconfigure', 'reset-admin', 'uninstall']);

/**
 * @param {object} options
 * @param {string} options.bundleDir
 * @param {object} [options.platform]
 * @param {string} [options.metaDir]
 * @param {string} [options.runtimeExe]
 * @param {boolean} [options.copyRuntime]
 * @param {string} [options.token]
 * @param {number} [options.port]
 * @param {object} [options.engineOptions]
 * @param {number} [options.idleTimeoutMs] بستن خودکار پس از بی‌کاری (۰ = خاموش)
 */
export async function startWizardServer({
  bundleDir,
  platform = createPlatform(),
  metaDir = null,
  runtimeExe = null,
  copyRuntime = null,
  token = null,
  port = 0,
  engineOptions = {},
  idleTimeoutMs = 0,
} = {}) {
  const authToken = token || crypto.randomBytes(24).toString('hex');
  const engine = new InstallerEngine({
    bundleDir,
    platform,
    metaDir,
    runtimeExe,
    copyRuntime,
    ...engineOptions,
  });
  const jobs = new Map();
  let activeJobId = null;
  let lastActivity = Date.now();
  let closed = false;

  function addJobEvent(job, ev) {
    job.events.push(ev);
    if (job.events.length > 4000) job.events.splice(0, job.events.length - 4000);
    const frame = `data: ${JSON.stringify(ev)}\n\n`;
    for (const res of job.subscribers) {
      try {
        res.write(frame);
      } catch {
        /* اتصال بسته است */
      }
    }
  }

  function finishJob(job, status, result, error) {
    job.status = status;
    job.finishedAt = Date.now();
    if (result !== undefined) job.result = result;
    if (error) {
      job.error = { message: error.message, code: error.code || null, detail: error.detail || null, rollback: error.rollback || null };
    }
    const endFrame = `event: end\ndata: ${JSON.stringify({ status, result: job.result ?? null, error: job.error || null })}\n\n`;
    for (const res of job.subscribers) {
      try {
        res.write(endFrame);
        res.end();
      } catch {
        /* بی‌اثر */
      }
    }
    job.subscribers.clear();
    if (activeJobId === job.id) activeJobId = null;
    const logDir = path.join(engine.metaDir, 'logs');
    writeJobLog(engine, job, path.join(logDir, `setup-${job.type}-${job.id}.log`));
    const targetDir = job.result?.installDir || job.params?.installDir;
    if (targetDir && fs.existsSync(path.join(targetDir, 'logs'))) {
      writeJobLog(engine, job, path.join(targetDir, 'logs', `setup-${job.type}-${job.id}.log`));
    }
  }

  function startJob(type, params) {
    if (activeJobId) throw Object.assign(new Error('یک عملیات دیگر در حال اجراست؛ تا پایان آن صبر کنید.'), { status: 409 });
    const job = {
      id: crypto.randomBytes(8).toString('hex'),
      type,
      params: redact({ ...params, admin: params.admin ? { username: params.admin.username, displayName: params.admin.displayName } : undefined }),
      status: 'running',
      createdAt: Date.now(),
      finishedAt: null,
      events: [],
      subscribers: new Set(),
      result: null,
      error: null,
    };
    jobs.set(job.id, job);
    activeJobId = job.id;
    const onEvent = (ev) => addJobEvent(job, ev);
    const run = async () => {
      let result;
      try {
        if (type === 'install') {
          result = await engine.install(params, { onEvent });
        } else if (type === 'update') {
          result = await engine.update(params, { onEvent });
        } else if (type === 'rollback') {
          result = await engine.rollback({ installDir: params.installDir }, { onEvent });
        } else if (type === 'reconfigure') {
          result = await engine.reconfigure({ installDir: params.installDir, changes: params.changes || {} }, { onEvent });
        } else if (type === 'reset-admin') {
          result = await engine.resetAdminPassword(
            { installDir: params.installDir, username: params.username || 'admin', password: params.password },
            { onEvent }
          );
        } else if (type === 'uninstall') {
          result = await engine.uninstall(
            {
              installDir: params.installDir,
              removeData: params.removeData === true,
              confirm: params.confirm === true,
              confirmRemoveData: params.confirmRemoveData === true,
            },
            { onEvent }
          );
        } else {
          throw Object.assign(new Error('نوع عملیات پشتیبانی نمی‌شود.'), { status: 400 });
        }
        finishJob(job, 'done', result, null);
      } catch (e) {
        finishJob(job, 'error', null, e);
      }
    };
    setImmediate(() => void run());
    return job;
  }

  function jobSnapshot(job) {
    return {
      id: job.id,
      type: job.type,
      params: job.params,
      status: job.status,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      result: job.result,
      error: job.error,
      eventCount: job.events.length,
    };
  }

  function validateJobRequest(type, params) {
    if (!JOB_TYPES.has(type)) throw Object.assign(new Error('نوع عملیات نامعتبر است.'), { status: 400 });
    if (!params || typeof params !== 'object') throw Object.assign(new Error('پارامترهای عملیات نامعتبر است.'), { status: 400 });
    if (type === 'install') {
      if (!params.installDir) throw Object.assign(new Error('مسیر نصب الزامی است.'), { status: 400 });
      if (!params.admin || !params.admin.username || !params.admin.password) {
        // ممکن است دادهٔ موجود از قبل مدیر داشته باشد؛ هسته تشخیص می‌دهد
        params.admin = params.admin || null;
      }
    }
    if (['update', 'rollback', 'reconfigure', 'reset-admin', 'uninstall'].includes(type) && !params.installDir) {
      throw Object.assign(new Error('مسیر نصب فعلی الزامی است.'), { status: 400 });
    }
    if (type === 'reset-admin' && !params.password) throw Object.assign(new Error('رمز عبور جدید الزامی است.'), { status: 400 });
    if (type === 'uninstall' && params.confirm !== true) {
      throw Object.assign(new Error('برای حذف، تأیید لازم است.'), { status: 400 });
    }
    return params;
  }

  const server = http.createServer(async (req, res) => {
    lastActivity = Date.now();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Cache-Control', 'no-store');

    const portNow = server.address() && typeof server.address() === 'object' ? server.address().port : 0;
    const allowedHosts = new Set([
      `127.0.0.1:${portNow}`,
      `localhost:${portNow}`,
      `[::1]:${portNow}`,
    ]);
    const hostHeader = String(req.headers.host || '').toLowerCase();
    if (portNow && !allowedHosts.has(hostHeader)) {
      return sendJson(res, 403, { ok: false, error: 'Host header rejected' });
    }
    const url = new URL(req.url || '/', `http://127.0.0.1:${portNow || 80}`);

    // فایل‌های ثابت رابط کاربری (بدون دادهٔ حساس و بدون نیاز به توکن)
    if (req.method === 'GET' && STATIC_FILES[url.pathname]) {
      const [name, type] = STATIC_FILES[url.pathname];
      try {
        const body = fs.readFileSync(path.join(UI_DIR, name));
        res.writeHead(200, { 'content-type': type, 'content-length': body.length, 'cache-control': 'no-store' });
        return res.end(body);
      } catch {
        return sendJson(res, 500, { ok: false, error: 'فایل رابط کاربری پیدا نشد.' });
      }
    }

    if (!url.pathname.startsWith('/api/')) return sendJson(res, 404, { ok: false, error: 'not found' });

    // بررسی Origin (اگر مرورگر فرستاده باشد) و توکن
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(String(origin))) {
      return sendJson(res, 403, { ok: false, error: 'Origin rejected' });
    }
    if (!safeEqual(req.headers['x-setup-token'], authToken)) {
      return sendJson(res, 401, { ok: false, error: 'توکن ویزارد نامعتبر است.' });
    }

    try {
      // --- state ---
      if (req.method === 'GET' && url.pathname === '/api/state') {
        return sendJson(res, 200, {
          ok: true,
          version: engine.version,
          system: engine.systemInfo(),
          activeJobId,
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/check-paths') {
        const body = await readBody(req);
        return sendJson(res, 200, { ok: true, ...engine.inspectInstallPaths(body) });
      }
      if (req.method === 'POST' && url.pathname === '/api/check-port') {
        const body = await readBody(req);
        const host = String(body.host || '127.0.0.1');
        const check = await checkPort({ host, port: body.port });
        let suggestion = null;
        if (!check.ok && (check.code === 'EADDRINUSE' || check.code === 'EACCES')) {
          const start = Math.min(65535, Math.max(1024, Number(body.port) + 1));
          suggestion = await findFreePort({ host, start });
        }
        return sendJson(res, 200, { ok: true, result: check, suggestion });
      }
      if (req.method === 'POST' && url.pathname === '/api/inspect-install') {
        const body = await readBody(req);
        if (!body.installDir) return sendJson(res, 400, { ok: false, error: 'مسیر نصب الزامی است.' });
        return sendJson(res, 200, { ok: true, result: engine.inspectInstallDir(String(body.installDir)) });
      }
      // --- jobs ---
      if (req.method === 'POST' && url.pathname === '/api/jobs') {
        const body = await readBody(req);
        const params = body.params && typeof body.params === 'object' ? { ...body.params } : {};
        validateJobRequest(body.type, params);
        const job = startJob(body.type, params);
        return sendJson(res, 202, { ok: true, jobId: job.id, job: jobSnapshot(job) });
      }
      if (req.method === 'GET' && url.pathname === '/api/jobs') {
        const list = [...jobs.values()].slice(-20).map(jobSnapshot);
        return sendJson(res, 200, { ok: true, jobs: list, activeJobId });
      }
      const jobMatch = url.pathname.match(/^\/api\/jobs\/([a-f0-9]+)(\/stream)?$/);
      if (req.method === 'GET' && jobMatch) {
        const job = jobs.get(jobMatch[1]);
        if (!job) return sendJson(res, 404, { ok: false, error: 'عملیات پیدا نشد.' });
        if (jobMatch[2]) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-store',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          for (const ev of job.events) res.write(`data: ${JSON.stringify(ev)}\n\n`);
          if (job.status === 'running') {
            job.subscribers.add(res);
            const ping = setInterval(() => {
              try {
                res.write(': ping\n\n');
              } catch {
                /* بی‌اثر */
              }
            }, 15000);
            req.on('close', () => {
              clearInterval(ping);
              job.subscribers.delete(res);
            });
          } else {
            res.write(`event: end\ndata: ${JSON.stringify({ status: job.status, result: job.result ?? null, error: job.error || null })}\n\n`);
            res.end();
          }
          return undefined;
        }
        const since = Math.max(0, Number(url.searchParams.get('since') || 0) || 0);
        return sendJson(res, 200, {
          ok: true,
          job: jobSnapshot(job),
          events: job.events.slice(since),
        });
      }
      // --- CA download ---
      if (req.method === 'GET' && url.pathname === '/api/ca') {
        const installDir = String(url.searchParams.get('installDir') || '');
        if (!installDir) return sendJson(res, 400, { ok: false, error: 'مسیر نصب الزامی است.' });
        const info = engine.inspectInstallDir(installDir);
        if (!info.config?.useTls || !info.config?.tlsDir) {
          return sendJson(res, 404, { ok: false, error: 'برای این نصب HTTPS فعال نیست.' });
        }
        const caPath = path.join(info.config.tlsDir, 'ca.crt');
        if (!fs.existsSync(caPath)) return sendJson(res, 404, { ok: false, error: 'فایل CA پیدا نشد.' });
        const body = fs.readFileSync(caPath);
        res.writeHead(200, {
          'content-type': 'application/x-pem-file',
          'content-length': body.length,
          'content-disposition': 'attachment; filename="netwatch-ca.crt"',
          'cache-control': 'no-store',
        });
        return res.end(body);
      }
      if (req.method === 'POST' && url.pathname === '/api/shutdown') {
        if (activeJobId) return sendJson(res, 409, { ok: false, error: 'تا پایان عملیات جاری نمی‌توان ویزارد را بست.' });
        sendJson(res, 200, { ok: true });
        setImmediate(() => closeServer());
        return undefined;
      }
      return sendJson(res, 404, { ok: false, error: 'not found' });
    } catch (e) {
      const status = e.status || 500;
      return sendJson(res, status, {
        ok: false,
        error: e.message || 'خطای داخلی',
        code: e.code || null,
        detail: e.detail || null,
      });
    }
  });

  let idleTimer = null;
  function closeServer() {
    if (closed) return;
    closed = true;
    if (idleTimer) clearInterval(idleTimer);
    for (const job of jobs.values()) {
      for (const sub of job.subscribers) {
        try {
          sub.end();
        } catch {
          /* بی‌اثر */
        }
      }
      job.subscribers.clear();
    }
    try {
      server.closeAllConnections?.();
    } catch {
      /* بی‌اثر */
    }
    try {
      server.close();
    } catch {
      /* بی‌اثر */
    }
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actualPort = server.address().port;
  if (idleTimeoutMs > 0) {
    idleTimer = setInterval(() => {
      if (!activeJobId && Date.now() - lastActivity > idleTimeoutMs) closeServer();
    }, Math.min(60000, Math.max(1000, Math.floor(idleTimeoutMs / 3))));
    idleTimer.unref?.();
  }
  const url = `http://127.0.0.1:${actualPort}/?token=${encodeURIComponent(authToken)}`;
  return {
    server,
    port: actualPort,
    token: authToken,
    url,
    engine,
    jobs,
    close: async () => {
      closeServer();
      await sleep(20);
    },
    getActiveJobId: () => activeJobId,
  };
}

export default { startWizardServer };

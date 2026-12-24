/**
 * NetWatch — شنوندهٔ کوچک کنترل روی loopback برای توقف نرم
 * ----------------------------------------------------------------
 * نصب‌کننده/بروزرسان برای توقف برنامه پیش از تعویض فایل‌ها از این مسیر
 * استفاده می‌کند. سرور فقط روی 127.0.0.1 گوش می‌دهد (حتی وقتی برنامه روی
 * 0.0.0.0 منتشر شده)، توکن ۲۵۶ بیتی اجباری است و توکن در فایل
 * `<dataDir>/runtime/control.json` با دسترسی محدود مالک نوشته می‌شود.
 * تنها دستور مجاز «توقف نرم» است؛ خاموشی همان مسیر امن shutdown برنامه را
 * طی می‌کند (Engine → SSE → Checkpoint → DB).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_BODY = 8 * 1024;

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  if (x.length !== y.length || x.length === 0) return false;
  return crypto.timingSafeEqual(x, y);
}

/**
 * @param {object} options
 * @param {(code?: number) => Promise<void>|void} options.shutdown
 * @param {string} options.dataDir
 * @param {string} [options.version]
 * @param {number} [options.appPort] پورت واقعی سرویس برنامه (برای بررسی سلامت)
 * @param {number} [options.port]  پیش‌فرض 0 (پورت آزاد loopback)
 * @param {() => void} [options.onError]
 */
export function startControlServer({ shutdown, dataDir, version = 'unknown', appPort = 0, port = 0, onError } = {}) {
  return new Promise((resolve, reject) => {
    const runtimeDir = path.join(dataDir, 'runtime');
    fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(runtimeDir, 0o700);
    } catch {
      /* ویندوز chmod را محدود پشتیبانی می‌کند */
    }
    const controlFile = path.join(runtimeDir, 'control.json');
    const token = crypto.randomBytes(32).toString('hex');
    let closed = false;
    let stopping = false;

    const deny = (res, status = 401) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: status === 401 ? 'unauthorized' : 'not found' }));
    };

    const server = http.createServer((req, res) => {
      res.setHeader('cache-control', 'no-store');
      if (req.socket.remoteAddress && !/^127\.0\.0\.1$|^::ffff:127\.0\.0\.1$|^::1$/.test(req.socket.remoteAddress)) {
        return deny(res, 403);
      }
      if (!safeEqual(req.headers['x-netwatch-control'], token)) return deny(res, 401);
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/ping') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: true, pid: process.pid, version }));
      }
      if (req.method === 'POST' && url.pathname === '/stop') {
        let body = '';
        let tooBig = false;
        req.on('data', (c) => {
          body += c;
          if (Buffer.byteLength(body) > MAX_BODY) tooBig = true;
        });
        req.on('end', () => {
          if (tooBig) return deny(res, 413);
          res.writeHead(202, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, pid: process.pid, stopping: true }));
          if (!stopping) {
            stopping = true;
            setImmediate(() => {
              Promise.resolve()
                .then(() => shutdown(0))
                .catch((e) => onError?.(e));
            });
          }
        });
        return undefined;
      }
      return deny(res, 404);
    });

    let finished = false;
    const finishResolve = (value) => {
      if (finished) return;
      finished = true;
      resolve(value);
    };

    server.once('error', (err) => {
      if (finished) {
        onError?.(err);
        return;
      }
      finished = true;
      reject(err);
    });

    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = addr && typeof addr === 'object' ? addr.port : 0;
      const info = {
        pid: process.pid,
        port: actualPort,
        appPort: Number(appPort) || 0,
        token,
        version,
        startedAt: Date.now(),
        controlFile,
      };
      try {
        const tmp = `${controlFile}.tmp-${process.pid}`;
        fs.writeFileSync(tmp, JSON.stringify(info, null, 2), { mode: 0o600 });
        fs.renameSync(tmp, controlFile);
        try {
          fs.chmodSync(controlFile, 0o600);
        } catch {
          /* بی‌اثر */
        }
      } catch (e) {
        try {
          server.close();
        } catch {
          /* بی‌اثر */
        }
        finished = true;
        reject(e);
        return;
      }
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          server.close();
        } catch {
          /* بی‌اثر */
        }
        try {
          const current = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
          if (safeEqual(current.token, token)) fs.rmSync(controlFile, { force: true });
        } catch {
          /* فایل حذف شده یا مال فرآیند دیگری است */
        }
      };
      finishResolve({ port: actualPort, controlFile, close, token, pid: process.pid });
    });
  });
}

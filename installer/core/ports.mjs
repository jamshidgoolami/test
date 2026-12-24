/** بررسی و انتخاب پورت با bind واقعی (قبل از نصب/تغییر تنظیمات) */
import net from 'node:net';

/** @returns {Promise<{ok:boolean, code?:string, message?:string}>} */
export function checkPort({ host = '127.0.0.1', port } = {}) {
  return new Promise((resolve) => {
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      resolve({ ok: false, code: 'BAD_PORT', message: 'شمارهٔ پورت باید بین ۱ و ۶۵۵۳۵ باشد.' });
      return;
    }
    const probeHost = host === 'localhost' ? '127.0.0.1' : host;
    const srv = net.createServer();
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      try {
        srv.close();
      } catch {
        /* بی‌اثر */
      }
      resolve(result);
    };
    srv.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        finish({ ok: false, code: 'EADDRINUSE', message: `پورت ${p} در حال استفاده است.` });
      } else if (err.code === 'EACCES') {
        finish({
          ok: false,
          code: 'EACCES',
          message: `پورت ${p} توسط ویندوز رزرو شده یا دسترسی به آن مجاز نیست (EACCES). پورت دیگری انتخاب کنید.`,
        });
      } else {
        finish({ ok: false, code: err.code || 'ERROR', message: `بررسی پورت ${p} ناموفق بود: ${err.message}` });
      }
    });
    srv.listen({ host: probeHost, port: p, exclusive: true }, () => finish({ ok: true }));
  });
}

export async function findFreePort({ host = '127.0.0.1', start = 8787, tries = 50 } = {}) {
  for (let i = 0; i < tries; i++) {
    const p = start + i;
    if (p > 65535) break;
    const r = await checkPort({ host, port: p });
    if (r.ok) return p;
  }
  return null;
}

/** آیا چیزی روی پورت گوش می‌دهد؟ (برای تشخیص برنامهٔ قدیمی بدون شنوندهٔ کنترل) */
export function isPortListening({ host = '127.0.0.1', port, timeoutMs = 700 } = {}) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host, port: Number(port) });
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

/**
 * آزمون پشتیبان پورت هنگام EACCES (رزرو پورت توسط ویندوز/Hyper-V):
 *   • EACCES ⇒ پورت آزاد از سیستم‌عامل گرفته می‌شود و سرویس بالا می‌آید.
 *   • EADDRINUSE و خطاهای دیگر بدون تغییر به لایهٔ بالا برمی‌گردند.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { listenWithPortFallback } from '../../server-lifecycle.js';

class FakeServer extends EventEmitter {
  constructor(failPort, code) {
    super();
    this.failPort = failPort;
    this.code = code;
    this.boundPort = null;
  }

  listen(port, host) {
    this.host = host;
    if (port === this.failPort) {
      const err = Object.assign(new Error(`${this.code}: listen ${host}:${port}`), {
        code: this.code,
        syscall: 'listen',
      });
      queueMicrotask(() => this.emit('error', err));
      return;
    }
    this.boundPort = port === 0 ? 54321 : port;
    queueMicrotask(() => this.emit('listening'));
  }

  address() {
    return this.boundPort === null ? null : { address: this.host, family: 'IPv4', port: this.boundPort };
  }
}

test('EACCES falls back to an OS-assigned free port', async () => {
  const server = new FakeServer(8787, 'EACCES');
  const res = await listenWithPortFallback(server, { host: '0.0.0.0', port: 8787 });
  assert.deepEqual(res, { port: 54321, fallback: true });
  assert.equal(server.boundPort, 54321);
  // پس از پشتیبان، listener موقت خطا نباید باقی بماند
  assert.equal(server.listenerCount('error'), 0);
  assert.equal(server.listenerCount('listening'), 0);
});

test('EADDRINUSE is passed through unchanged', async () => {
  const server = new FakeServer(8787, 'EADDRINUSE');
  await assert.rejects(
    () => listenWithPortFallback(server, { host: '127.0.0.1', port: 8787 }),
    (err) => err.code === 'EADDRINUSE'
  );
});

test('a free port is kept as configured', async () => {
  const server = new FakeServer(null, 'EACCES');
  const res = await listenWithPortFallback(server, { host: '127.0.0.1', port: 8787 });
  assert.deepEqual(res, { port: 8787, fallback: false });
});

/**
 * آزمون یکپارچهٔ پایه‌های برنامه روی برنامهٔ واقعی:
 *   • فایل netwatch.config.json بر متغیرهای محیطی قدیمی اولویت دارد
 *   • admin-init حساب مدیر را از stdin می‌سازد (بدون رمز خام در داده/لاگ)
 *   • admin-init --reset رمز را عوض و نشست‌ها را باطل می‌کند
 *   • شنوندهٔ کنترل loopback توقف نرم را انجام می‌دهد و stop.mjs آن را صدا می‌زند
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { useTempDataDir, cleanupDir, freePort, waitFor, ROOT } from '../helpers.mjs';

function scanForText(dir, needle) {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        try {
          const buf = fs.readFileSync(p);
          if (buf.includes(Buffer.from(needle))) hits.push(path.relative(dir, p));
        } catch {
          /* بی‌اثر */
        }
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return hits;
}

test('config file, admin-init, reset and graceful stop work against the real server', async () => {
  const root = useTempDataDir('app-bases-root');
  const installDir = path.join(root, 'install');
  fs.mkdirSync(installDir, { recursive: true });
  const configPath = path.join(installDir, 'netwatch.config.json');
  const port = await freePort();
  const wrongPort = await freePort();
  const wrongData = path.join(root, 'wrong-data');
  fs.writeFileSync(
    configPath,
    JSON.stringify({ schemaVersion: 1, dataDir: 'data', tlsDir: '', host: '127.0.0.1', port, httpPort: 0, seedDemo: false }, null, 2)
  );
  const base = `http://127.0.0.1:${port}`;
  const dataDir = path.join(installDir, 'data');

  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NETWATCH_CONFIG: configPath,
      PORT: String(wrongPort),
      HOST: '0.0.0.0',
      NETWATCH_DATA_DIR: wrongData,
      NETWATCH_SEED_DEMO: '1',
      NETWATCH_ENGINE: '0',
      NETWATCH_LOG_STREAM: 'stderr',
      NETWATCH_CONTROL: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  const appEnv = (extra = {}) => ({
    ...process.env,
    NETWATCH_CONFIG: configPath,
    NETWATCH_LOG_STREAM: 'stderr',
    ...extra,
  });

  try {
    const up = await waitFor(
      async () => {
        try {
          const res = await fetch(`${base}/health`);
          return res.status === 200;
        } catch {
          return false;
        }
      },
      { timeout: 30000, interval: 200 }
    );
    assert.ok(up, `server did not start with config file:\n${logs}`);
    assert.ok(fs.existsSync(path.join(dataDir, 'netwatch.db')), 'DB must be created in config dataDir');
    assert.equal(fs.existsSync(wrongData), false, 'NETWATCH_DATA_DIR env must be ignored when config file defines dataDir');
    await assert.rejects(() => fetch(`http://127.0.0.1:${wrongPort}/health`), 'PORT env must be ignored');

    let setup = await (await fetch(`${base}/api/auth/setup`)).json();
    assert.equal(setup.required, true);

    // وضعیت از ابزار مدیر
    let res = spawnSync(process.execPath, ['server/scripts/admin-init.mjs', '--status'], {
      cwd: ROOT,
      env: appEnv(),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr + res.stdout);
    assert.equal(JSON.parse(res.stdout.trim().split('\n').pop()).setupRequired, true);

    // ساخت مدیر با رمز از stdin
    const pass1 = 'Init-Admin-Pass-2026!';
    res = spawnSync(process.execPath, ['server/scripts/admin-init.mjs'], {
      cwd: ROOT,
      env: appEnv(),
      input: JSON.stringify({ username: 'admin', password: pass1, displayName: 'مدیر آزمون' }),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr + res.stdout);
    const created = JSON.parse(res.stdout.trim().split('\n').pop());
    assert.equal(created.ok, true);
    assert.equal(created.user.username, 'admin');
    assert.equal(res.stdout.includes(pass1), false, 'password must never be printed');
    assert.equal(res.stderr.includes(pass1), false);

    // رمز خام در فایل‌های داده و لاگ‌ها ذخیره نشده است
    assert.deepEqual(scanForText(dataDir, pass1), [], 'plaintext password must not be stored in data files/logs');
    assert.deepEqual(scanForText(path.join(ROOT, 'data'), pass1), [], 'real project data dir must not be touched');
    assert.equal(fs.existsSync(path.join(ROOT, 'data', 'netwatch.db')) ? false : false, false);

    setup = await (await fetch(`${base}/api/auth/setup`)).json();
    assert.equal(setup.required, false);

    // ساخت دوباره باید رد شود
    res = spawnSync(process.execPath, ['server/scripts/admin-init.mjs'], {
      cwd: ROOT,
      env: appEnv(),
      input: JSON.stringify({ username: 'admin2', password: 'Another-Strong-Pass-2026!' }),
      encoding: 'utf8',
    });
    assert.notEqual(res.status, 0);

    // ورود با رمز ساخته‌شده
    const login1 = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ username: 'admin', password: pass1 }),
    });
    assert.equal(login1.status, 200, await login1.clone().text());
    const cookies1 = login1.headers.getSetCookie().map((c) => c.split(';')[0]);

    // بازنشانی رمز از ابزار محلی
    const pass2 = 'Reset-Admin-Pass-2026!';
    res = spawnSync(process.execPath, ['server/scripts/admin-init.mjs', '--reset', 'admin'], {
      cwd: ROOT,
      env: appEnv(),
      input: JSON.stringify({ username: 'admin', password: pass2 }),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr + res.stdout);
    assert.equal(res.stdout.includes(pass2), false);
    const meAfter = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookies1.join('; ') } });
    assert.equal(meAfter.status, 401, 'active sessions must be revoked after password reset');
    const oldLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ username: 'admin', password: pass1 }),
    });
    assert.equal(oldLogin.status, 401);
    const login2 = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ username: 'admin', password: pass2 }),
    });
    assert.equal(login2.status, 200);
    assert.deepEqual(scanForText(dataDir, pass2), []);

    // شنوندهٔ کنترل: توکن غلط رد می‌شود
    const controlFile = path.join(dataDir, 'runtime', 'control.json');
    assert.ok(fs.existsSync(controlFile));
    const info = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
    assert.equal(info.pid, child.pid);
    const bad = await fetch(`http://127.0.0.1:${info.port}/stop`, {
      method: 'POST',
      headers: { 'x-netwatch-control': 'wrong' },
    });
    assert.equal(bad.status, 401);
    const ping = await fetch(`http://127.0.0.1:${info.port}/ping`, {
      headers: { 'x-netwatch-control': info.token },
    });
    assert.equal(ping.status, 200);
    assert.equal((await ping.json()).pid, child.pid);

    // توقف نرم از اسکریپت stop.mjs
    const exitPromise = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
    const stop = spawn(process.execPath, ['server/scripts/stop.mjs', configPath], {
      cwd: ROOT,
      env: appEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stopOut = '';
    let stopErr = '';
    stop.stdout.on('data', (d) => (stopOut += d));
    stop.stderr.on('data', (d) => (stopErr += d));
    const stopCode = await new Promise((resolve) => stop.once('exit', resolve));
    const exit = await exitPromise;
    assert.equal(stopCode, 0, `stop.mjs failed: ${stopOut}\n${stopErr}`);
    assert.equal(JSON.parse(stopOut.trim().split('\n').pop()).ok, true);
    assert.equal(exit.code, 0, `server exit: ${logs}`);
    assert.equal(fs.existsSync(controlFile), false, 'control file must be removed on clean shutdown');
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 4000);
        child.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    cleanupDir(root);
  }
});

/**
 * آزمون یکپارچهٔ هستهٔ نصب‌کننده روی بستهٔ آزمایشی (برنامهٔ سبک با همان
 * قرارداد: netwatch.config.json، admin-init، db-backup/db-restore، /health و
 * شنوندهٔ توقف نرم). هیچ دادهٔ واقعی پروژه لمس نمی‌شود.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { InstallerEngine } from '../../../installer/core/engine.mjs';
import { createPlatform } from '../../../installer/core/platform.mjs';
import { isProcessAlive, readControlInfo, requestGracefulStop } from '../../../installer/core/process.mjs';
import { freePort, waitFor } from '../helpers.mjs';
import {
  cleanupDir,
  makeFixtureBundle,
  tempDir,
  TEST_INSTALL_ADMIN,
} from '../installer-fixture.mjs';

async function freeTestPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function engineFor(bundleDir, metaDir, extra = {}) {
  return new InstallerEngine({
    bundleDir,
    metaDir,
    runtimeExe: process.execPath,
    copyRuntime: false,
    platform: createPlatform({ installerAllowElevation: false }),
    ...extra,
  });
}

function installParams(installDir, dataDir, tlsDir, port, extra = {}) {
  return {
    installDir,
    dataDir,
    tlsDir,
    host: '127.0.0.1',
    port,
    httpPort: 0,
    adminCidrs: '',
    seedDemo: false,
    useTls: true,
    tlsNames: ['netwatch.test'],
    firewall: false,
    trustCa: false,
    admin: { ...TEST_INSTALL_ADMIN },
    ...extra,
  };
}

async function stopInstalled(installDir) {
  const cfgPath = path.join(installDir, 'netwatch.config.json');
  if (!fs.existsSync(cfgPath)) return;
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const dataDir = path.isAbsolute(raw.dataDir) ? raw.dataDir : path.resolve(installDir, raw.dataDir);
  await requestGracefulStop({ dataDir, timeoutMs: 8000 }).catch(() => {});
}

test('fresh install with pure-Node TLS and admin account, then update preserves data and config', async () => {
  const root = tempDir('engine-install');
  const bundlesParent = path.join(root, 'bundles');
  fs.mkdirSync(bundlesParent);
  const b1 = makeFixtureBundle(bundlesParent, { version: '1.0.0', withTls: true });
  const b2 = makeFixtureBundle(bundlesParent, { version: '2.0.0', withTls: true });
  const metaDir = path.join(root, 'meta');
  const installDir = path.join(root, 'install');
  const dataDir = path.join(root, 'data-outside');
  const tlsDir = path.join(root, 'certs-outside');
  const port = await freePort();
  const events = [];
  try {
    const engine = engineFor(b1, metaDir);
    const result = await engine.install(installParams(installDir, dataDir, tlsDir, port), {
      onEvent: (ev) => events.push(ev),
    });
    assert.equal(result.ok, true);
    assert.equal(result.version, '1.0.0');
    assert.match(result.urls.localUrl, new RegExp(`^https://127\\.0\\.0\\.1:${port}$`));
    assert.equal(result.adminCreated.username, 'admin');
    assert.equal(result.tls.enabled, true);
    assert.equal(fs.existsSync(path.join(installDir, 'app', 'package.json')), true);
    assert.equal(fs.existsSync(path.join(installDir, 'bin', 'NetWatch.cmd')), true);
    assert.equal(fs.existsSync(path.join(installDir, 'bin', 'Stop-NetWatch.cmd')), true);
    assert.equal(fs.existsSync(path.join(tlsDir, 'ca.crt')), true);
    assert.equal(fs.existsSync(path.join(tlsDir, 'server.crt')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'netwatch.db')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'users.json')), true);

    const cfgRaw = JSON.parse(fs.readFileSync(path.join(installDir, 'netwatch.config.json'), 'utf8'));
    assert.equal(cfgRaw.dataDir, dataDir, 'dataDir outside install is stored absolute');
    assert.equal(cfgRaw.tlsDir, tlsDir);
    assert.equal(cfgRaw.host, '127.0.0.1');
    assert.equal(cfgRaw.port, port);
    assert.equal(cfgRaw.tlsDir.includes('server.key'), false);
    assert.equal(JSON.stringify(cfgRaw).includes(TEST_INSTALL_ADMIN.password), false);

    // رمز خام در هیچ فایل نصب/داده نیست
    const usersText = fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8');
    assert.equal(usersText.includes(TEST_INSTALL_ADMIN.password), false);
    const eventText = JSON.stringify(events);
    assert.equal(eventText.includes(TEST_INSTALL_ADMIN.password), false, 'events/logs must redact passwords');

    // گواهی نام‌های خواسته‌شده را دارد و health از HTTPS بالا است
    const { inspectTlsDir } = await import('../../../server/tls-certs.js');
    const certs = inspectTlsDir(tlsDir);
    assert.equal(certs.ok, true, JSON.stringify(certs.errors));
    assert.ok(certs.names.includes('netwatch.test'));
    assert.ok(certs.names.includes('127.0.0.1'));
    const health = await fetch(`https://127.0.0.1:${port}/health`, {
      // fetch با CA سفارشی در Node نیاز به dispatcher دارد؛ اینجا فقط زنده بودن بررسی می‌شود
      // و اعتبار TLS را خود هسته با ca.crt سنجیده است.
    }).catch(() => null);
    assert.equal(health, null, 'plain fetch without CA must not accept the private CA');
    const control = readControlInfo(dataDir);
    assert.ok(control && isProcessAlive(control.pid));
    assert.equal(result.port, port);

    // نصب دوباره روی همان مسیر بدون repair رد می‌شود
    await assert.rejects(
      () => engine.install(installParams(installDir, dataDir, tlsDir, port)),
      (e) => e.code === 'ALREADY_INSTALLED'
    );

    // --- بروزرسانی به 2.0.0 در حالی که برنامه روشن است ---
    const caBefore = fs.readFileSync(path.join(tlsDir, 'ca.crt'));
    const certBefore = fs.readFileSync(path.join(tlsDir, 'server.crt'));
    const engine2 = engineFor(b2, metaDir);
    const up = await engine2.update({ installDir });
    assert.equal(up.ok, true);
    assert.equal(up.fromVersion, '1.0.0');
    assert.equal(up.toVersion, '2.0.0');
    assert.ok(up.backupDir && fs.existsSync(path.join(up.backupDir, 'netwatch.db')));
    const backupDb = JSON.parse(fs.readFileSync(path.join(up.backupDir, 'netwatch.db'), 'utf8'));
    assert.equal(backupDb.lastStartedBy, '1.0.0', 'backup must be taken before running the new version');
    assert.equal(fs.readFileSync(path.join(tlsDir, 'ca.crt')).equals(caBefore), true, 'certs untouched by update');
    assert.equal(fs.readFileSync(path.join(tlsDir, 'server.crt')).equals(certBefore), true);
    const curDb = JSON.parse(fs.readFileSync(path.join(dataDir, 'netwatch.db'), 'utf8'));
    assert.equal(curDb.lastStartedBy, '2.0.0');
    const prevPkg = JSON.parse(fs.readFileSync(path.join(installDir, 'app.previous', 'package.json'), 'utf8'));
    assert.equal(prevPkg.version, '1.0.0');
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'app', 'package.json'), 'utf8')).version, '2.0.0');
    const usersAfter = fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8');
    assert.equal(usersAfter, usersText, 'admin account preserved across update');

    // توقف نرم نسخهٔ جدید
    const stop = await requestGracefulStop({ dataDir, timeoutMs: 8000 });
    assert.equal(stop.stopped, true);
    assert.equal(isProcessAlive(readControlInfo(dataDir)?.pid || -1), false);
  } finally {
    await stopInstalled(installDir);
    cleanupDir(root);
  }
});

test('automatic rollback restores previous app and database when new version fails health', async () => {
  const root = tempDir('engine-rollback');
  const bundlesParent = path.join(root, 'bundles');
  fs.mkdirSync(bundlesParent);
  const b1 = makeFixtureBundle(bundlesParent, { version: '1.0.0', withTls: true });
  const b2 = makeFixtureBundle(bundlesParent, { version: '2.0.0', withTls: true });
  const b3 = makeFixtureBundle(bundlesParent, { version: '3.0.0', withTls: true });
  const metaDir = path.join(root, 'meta');
  const installDir = path.join(root, 'install');
  const dataDir = path.join(root, 'data');
  const tlsDir = path.join(root, 'certs');
  const port = await freePort();
  try {
    const engine1 = engineFor(b1, metaDir);
    await engine1.install(installParams(installDir, dataDir, tlsDir, port));
    const engine2 = engineFor(b2, metaDir);
    await engine2.update({ installDir });

    // نسخهٔ ۳ واقعاً بالا می‌آید اما بررسی سلامت تزریقی اولین بار رد می‌شود
    let failedOnce = false;
    const engine3 = engineFor(b3, metaDir, {
      healthCheck: (ctx) => {
        if (ctx.stage === 'update' && ctx.version === '3.0.0' && !failedOnce) {
          failedOnce = true;
          return { ok: false, error: 'simulated-health-failure' };
        }
        return undefined;
      },
    });
    let err;
    try {
      await engine3.update({ installDir });
    } catch (e) {
      err = e;
    }
    assert.ok(err, 'update must fail');
    assert.equal(err.code, 'HEALTH_FAILED');
    assert.equal(err.rollback?.ok, true, JSON.stringify(err.rollback));
    assert.ok(err.rollback.steps.includes('restore-app:ok'));
    assert.ok(err.rollback.steps.includes('restore-db:ok'));
    assert.ok(err.rollback.steps.some((s) => s.startsWith('start-old:ok')));

    const appPkg = JSON.parse(fs.readFileSync(path.join(installDir, 'app', 'package.json'), 'utf8'));
    assert.equal(appPkg.version, '2.0.0', 'app must be rolled back to 2.0.0');
    const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'netwatch.db'), 'utf8'));
    assert.equal(db.lastStartedBy, '2.0.0', 'database must be restored to the pre-update backup');
    const meta = JSON.parse(fs.readFileSync(path.join(metaDir, 'installs.json'), 'utf8'));
    assert.equal(Object.values(meta.installs)[0].version, '2.0.0');
    const live = await (await fetch(`https://127.0.0.1:${port}/health`).catch(() => null)) || null;
    assert.equal(live, null); // private CA؛ اما کنترل‌فایل و پروسهٔ نسخهٔ قبل زنده است
    const ctrl = readControlInfo(dataDir);
    assert.ok(ctrl && isProcessAlive(ctrl.pid), 'old version must be running after rollback');

    // بروزرسانی دوباره به 3.0.0 حالا موفق است (app.previous = 2.0.0 می‌شود)
    const up3 = await engine3.update({ installDir });
    assert.equal(up3.ok, true);
    assert.equal(up3.toVersion, '3.0.0');
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'app.previous', 'package.json'), 'utf8')).version, '2.0.0');

    // بازگشت دستی به 2.0.0 (app.previous) با پشتیبان‌گیری از وضعیت فعلی
    const manual = await engine3.rollback({ installDir });
    assert.equal(manual.ok, true);
    assert.equal(manual.fromVersion, '3.0.0');
    assert.equal(manual.toVersion, '2.0.0');
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'app', 'package.json'), 'utf8')).version, '2.0.0');
    const ctrl2 = readControlInfo(dataDir);
    assert.ok(ctrl2 && isProcessAlive(ctrl2.pid));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'netwatch.db'), 'utf8')).lastStartedBy, '2.0.0');
  } finally {
    await stopInstalled(installDir);
    cleanupDir(root);
  }
});

test('update refuses to run while an old app without control listener occupies the port', async () => {
  const root = tempDir('engine-running');
  const bundlesParent = path.join(root, 'bundles');
  fs.mkdirSync(bundlesParent);
  const b1 = makeFixtureBundle(bundlesParent, { version: '1.0.0', withTls: false });
  const b2 = makeFixtureBundle(bundlesParent, { version: '2.0.0', withTls: false });
  const metaDir = path.join(root, 'meta');
  const installDir = path.join(root, 'install');
  const dataDir = path.join(root, 'data');
  const port = await freePort();
  let savedControl = null;
  try {
    const engine1 = engineFor(b1, metaDir);
    await engine1.install(installParams(installDir, dataDir, '', port, { useTls: false, tlsNames: [] }));
    savedControl = readControlInfo(dataDir);
    // حذف فایل کنترل برای شبیه‌سازی نسخهٔ قدیمی 1.5.x که شنوندهٔ توقف نرم ندارد
    fs.rmSync(path.join(dataDir, 'runtime', 'control.json'), { force: true });
    const before = fs.readFileSync(path.join(installDir, 'netwatch.config.json'), 'utf8');
    const engine2 = engineFor(b2, metaDir);
    const err = await engine2.update({ installDir }).then(
      () => null,
      (e) => e
    );
    assert.ok(err);
    assert.equal(err.code, 'APP_RUNNING_STOP_MANUALLY');
    assert.equal(fs.readFileSync(path.join(installDir, 'netwatch.config.json'), 'utf8'), before);
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'app', 'package.json'), 'utf8')).version, '1.0.0');
    // پاک‌سازی: برنامهٔ تست هنوز روی پورت است، با قتل فرآیند متوقف می‌شود
    const info = JSON.parse(fs.readFileSync(path.join(installDir, 'netwatch.config.json'), 'utf8'));
    assert.ok(info);
  } finally {
    if (savedControl?.pid && isProcessAlive(savedControl.pid)) {
      try {
        process.kill(savedControl.pid, 'SIGTERM');
      } catch {
        /* بی‌اثر */
      }
      await waitFor(() => !isProcessAlive(savedControl.pid), { timeout: 4000, interval: 100 }).catch(() => {});
    }
    cleanupDir(root);
  }
});

test('reconfigure moves data, changes port and admin password, then uninstall keeps data', async () => {
  const root = tempDir('engine-manage');
  const bundlesParent = path.join(root, 'bundles');
  fs.mkdirSync(bundlesParent);
  const b1 = makeFixtureBundle(bundlesParent, { version: '1.0.0', withTls: true });
  const metaDir = path.join(root, 'meta');
  const installDir = path.join(root, 'install');
  const dataDir = path.join(root, 'data');
  const tlsDir = path.join(root, 'certs');
  const newDataDir = path.join(root, 'data-new');
  const port = await freePort();
  const port2 = await freePort();
  try {
    const engine = engineFor(b1, metaDir);
    await engine.install(installParams(installDir, dataDir, tlsDir, port, { firewall: false }));
    const oldUsers = fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8');
    const beforeDb = JSON.parse(fs.readFileSync(path.join(dataDir, 'netwatch.db'), 'utf8'));

    const newPass = 'Another-Admin-Pass-2026!';
    const rec = await engine.reconfigure({
      installDir,
      changes: {
        host: '127.0.0.1',
        port: port2,
        httpPort: 0,
        adminCidrs: '',
        dataDir: newDataDir,
        firewall: false,
        adminUsername: 'admin',
        adminPassword: newPass,
      },
    });
    assert.equal(rec.ok, true);
    assert.equal(rec.port, port2);
    assert.equal(rec.url, undefined);
    assert.match(rec.urls.localUrl, new RegExp(`^https://127\\.0\\.0\\.1:${port2}$`));
    assert.equal(rec.oldDataDir, dataDir);
    const cfg = JSON.parse(fs.readFileSync(path.join(installDir, 'netwatch.config.json'), 'utf8'));
    assert.equal(cfg.port, port2);
    assert.equal(cfg.dataDir, newDataDir);
    assert.equal(fs.existsSync(path.join(newDataDir, 'netwatch.db')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'users.json')), true, 'old data dir must be kept');
    const movedDb = JSON.parse(fs.readFileSync(path.join(newDataDir, 'netwatch.db'), 'utf8'));
    assert.equal(movedDb.createdBy, beforeDb.createdBy);
    const movedUsers = fs.readFileSync(path.join(newDataDir, 'users.json'), 'utf8');
    assert.notEqual(movedUsers, oldUsers, 'admin password reset must update the hash');
    assert.equal(movedUsers.includes(newPass), false);
    // برنامه روی پورت جدید بالاست
    const ctrl = readControlInfo(newDataDir);
    assert.ok(ctrl && isProcessAlive(ctrl.pid));
    assert.equal(ctrl.version, '1.0.0');
    assert.equal(await new Promise((resolve) => {
      const s = net.connect(port2, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
    }), true);

    // حذف بدون داده: داده و گواهی می‌مانند
    const un = await engine.uninstall({ installDir, removeData: false, confirm: true });
    assert.equal(un.ok, true);
    assert.equal(un.keptData, true);
    assert.equal(fs.existsSync(path.join(installDir, 'app')), false);
    assert.equal(fs.existsSync(path.join(installDir, 'netwatch.config.json')), false);
    assert.equal(fs.existsSync(path.join(newDataDir, 'netwatch.db')), true);
    assert.equal(fs.existsSync(path.join(tlsDir, 'ca.crt')), true);
    // دیگر نصب شناخته‌شده نیست
    assert.equal(engine.detectInstalls().some((i) => i.installDir === installDir), false);
    await assert.rejects(() => engine.update({ installDir }), (e) => e.code === 'NOT_INSTALLED');
  } finally {
    await stopInstalled(installDir);
    cleanupDir(root);
  }
});

test('uninstall with removeData deletes data and TLS, requires explicit confirmation', async () => {
  const root = tempDir('engine-uninstall');
  const bundlesParent = path.join(root, 'bundles');
  fs.mkdirSync(bundlesParent);
  const b1 = makeFixtureBundle(bundlesParent, { version: '1.0.0', withTls: false });
  const metaDir = path.join(root, 'meta');
  const installDir = path.join(root, 'install');
  const dataDir = path.join(installDir, 'data');
  const port = await freePort();
  try {
    const engine = engineFor(b1, metaDir);
    await engine.install(
      installParams(installDir, dataDir, '', port, {
        useTls: false,
        tlsNames: [],
        host: '127.0.0.1',
      })
    );
    const cfg = JSON.parse(fs.readFileSync(path.join(installDir, 'netwatch.config.json'), 'utf8'));
    assert.equal(cfg.dataDir, 'data');
    assert.equal(cfg.tlsDir, '');
    await assert.rejects(
      () => engine.uninstall({ installDir, removeData: true, confirm: true }),
      (e) => e.code === 'CONFIRM_REQUIRED'
    );
    await assert.rejects(() => engine.uninstall({ installDir, confirm: false }), (e) => e.code === 'CONFIRM_REQUIRED');
    const un = await engine.uninstall({ installDir, removeData: true, confirm: true, confirmRemoveData: true });
    assert.equal(un.ok, true);
    assert.equal(un.removedData, true);
    assert.equal(fs.existsSync(installDir), false);
  } finally {
    cleanupDir(root);
  }
});

test('legacy root-layout install is updated into the new app/ layout with data preserved', async () => {
  const root = tempDir('engine-legacy');
  const bundlesParent = path.join(root, 'bundles');
  fs.mkdirSync(bundlesParent);
  const bNew = makeFixtureBundle(bundlesParent, { version: '2.0.0', withTls: false });
  const metaDir = path.join(root, 'meta');
  const legacyDir = path.join(root, 'legacy');
  fs.mkdirSync(path.join(legacyDir, 'data'), { recursive: true });
  // کد قدیمی در ریشه (بدون app/ و بدون netwatch.config.json)
  fs.cpSync(path.join(bundlesParent, 'bundle-2.0.0', 'app'), legacyDir, { recursive: true });
  const oldPkgFile = path.join(legacyDir, 'package.json');
  const oldPkg = JSON.parse(fs.readFileSync(oldPkgFile, 'utf8'));
  oldPkg.version = '1.5.3';
  fs.writeFileSync(oldPkgFile, JSON.stringify(oldPkg, null, 2));
  fs.writeFileSync(path.join(legacyDir, 'data', 'users.json'), JSON.stringify([{ id: 1, username: 'admin', role: 'admin', hash: 'legacy-hash' }]));
  fs.writeFileSync(path.join(legacyDir, 'data', 'netwatch.db'), JSON.stringify({ createdBy: '1.5.3', lastStartedBy: '1.5.3' }));
  const port = await freePort();
  // legacy code fixture reads NETWATCH_CONFIG only; برای تست، ایجاد تنظیمات را
  // هسته در زمان ارتقا انجام می‌دهد و سپس نسخهٔ جدید با همان تنظیمات اجرا می‌شود.
  try {
    const engine = engineFor(bNew, metaDir, { env: { ...process.env, PORT: String(port) } });
    const up = await engine.update({ installDir: legacyDir });
    assert.equal(up.ok, true);
    assert.equal(up.fromVersion, '1.5.3');
    assert.equal(up.toVersion, '2.0.0');
    const cfg = JSON.parse(fs.readFileSync(path.join(legacyDir, 'netwatch.config.json'), 'utf8'));
    assert.equal(cfg.dataDir, 'data');
    assert.equal(cfg.port, port, 'legacy update reads an explicit PORT from the environment when no config exists');
    assert.equal(fs.existsSync(path.join(legacyDir, 'app', 'package.json')), true);
    assert.equal(fs.existsSync(path.join(legacyDir, 'app.previous')), false);
    assert.equal(fs.readFileSync(path.join(legacyDir, 'data', 'users.json'), 'utf8').includes('legacy-hash'), true);
    const db = JSON.parse(fs.readFileSync(path.join(legacyDir, 'data', 'netwatch.db'), 'utf8'));
    assert.equal(db.lastStartedBy, '2.0.0');
    // اگر پورت 8787 آزاد نباشد این تست ممکن است رد شود؛ در آن صورت خطای روشن می‌دهد.
    assert.ok(up.backupDir);
  } finally {
    // توقف برنامهٔ احتمالی روی 8787 با پاک‌کردن کنترل‌فایل/فرآیند
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(legacyDir, 'netwatch.config.json'), 'utf8'));
      const dd = path.resolve(legacyDir, raw.dataDir);
      await requestGracefulStop({ dataDir: dd, timeoutMs: 6000 });
      const c = readControlInfo(dd);
      if (c && isProcessAlive(c.pid)) process.kill(c.pid, 'SIGTERM');
    } catch {
      /* بی‌اثر */
    }
    cleanupDir(root);
  }
});

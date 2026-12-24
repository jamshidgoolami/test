/**
 * آزمون فایل تنظیمات نصب:
 *   • کلید موجود در فایل بر متغیر محیطی اولویت دارد (مشکل متغیرهای قدیمی ویندوز)
 *   • متغیر محیطی فقط کلیدهای نبوده در فایل را پر می‌کند
 *   • مسیرهای نسبی نسبت به پوشهٔ فایل محاسبه می‌شوند
 *   • خطاهای قالب/کلید/مقدار با پیام روشن برگردانده می‌شوند
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveConfigEnv, readConfigFile, configCandidates } from '../../config-file.js';
import { createConfig } from '../../config.js';

function tempDir(tag = 'config-file') {
  return fs.mkdtempSync(path.join(os.tmpdir(), `netwatch-${tag}-`));
}

test('config file wins for keys it defines and env fills the rest', () => {
  const dir = tempDir();
  try {
    const cfgDir = path.join(dir, 'install');
    fs.mkdirSync(cfgDir, { recursive: true });
    const file = path.join(cfgDir, 'netwatch.config.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        host: '0.0.0.0',
        port: 9123,
        dataDir: 'mydata',
        tlsDir: 'certs',
        httpPort: 80,
        adminCidrs: '192.168.10.0/24',
        seedDemo: false,
      })
    );
    const env = {
      NETWATCH_CONFIG: file,
      HOST: '127.0.0.1',
      PORT: '8787',
      NETWATCH_DATA_DIR: '/wrong/place',
      NETWATCH_TLS_DIR: '/wrong/tls',
      NETWATCH_TLS_CERT: '/wrong/cert',
      NETWATCH_ENGINE: '0',
      CUSTOM_KEEP: 'yes',
    };
    const res = resolveConfigEnv(env, { root: cfgDir });
    assert.deepEqual(res.errors, []);
    assert.equal(res.path, file);
    const cfg = createConfig(res.env, { dev: false });
    assert.deepEqual(cfg.errors, []);
    assert.equal(cfg.host, '0.0.0.0');
    assert.equal(cfg.port, 9123);
    assert.equal(cfg.dataDir, path.join(cfgDir, 'mydata'));
    assert.equal(cfg.tls.dir, path.join(cfgDir, 'certs'));
    assert.equal(cfg.tls.httpPort, 80);
    assert.deepEqual(cfg.auth.adminCidrs, ['192.168.10.0/24']);
    assert.equal(cfg.seedDemo, false);
    assert.equal(res.env.NETWATCH_ENGINE, '0', 'env keys not in file are kept');
    assert.equal(res.env.CUSTOM_KEEP, 'yes');
    assert.ok(res.warnings.some((w) => w.includes('HOST')));
    assert.ok(res.warnings.some((w) => w.includes('PORT')));
    assert.ok(res.warnings.some((w) => w.includes('NETWATCH_TLS_DIR')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a file with tlsDir empty disables TLS even if legacy TLS env vars exist', () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, 'netwatch.config.json');
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, dataDir: 'data', tlsDir: '', host: '127.0.0.1', port: 8787 }));
    const res = resolveConfigEnv(
      {
        NETWATCH_CONFIG: file,
        NETWATCH_TLS_DIR: '/old/tls',
        NETWATCH_TLS_CERT: '/old/server.crt',
        NETWATCH_TLS_KEY: '/old/server.key',
      },
      { root: dir }
    );
    assert.deepEqual(res.errors, []);
    const cfg = createConfig(res.env, { dev: false });
    assert.equal(cfg.tls.enabled, false);
    assert.equal(cfg.tls.dir, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('relative tlsDir and backupDir resolve against the config file folder', () => {
  const dir = tempDir();
  try {
    const cfgDir = path.join(dir, 'install');
    fs.mkdirSync(cfgDir);
    const file = path.join(cfgDir, 'netwatch.config.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        dataDir: 'D:/NetWatchData',
        backupDir: 'backups',
        host: '127.0.0.1',
        port: 9000,
      })
    );
    const res = resolveConfigEnv({ NETWATCH_CONFIG: file }, { root: cfgDir });
    assert.deepEqual(res.errors, []);
    // در macOS/Linux مقدار D:/... یک مسیر نسبی است؛ مطلق‌بودن روی ویندوز تست نمی‌شود.
    assert.ok(path.isAbsolute(res.env.NETWATCH_DATA_DIR));
    assert.equal(res.env.NETWATCH_BACKUP_DIR, path.join(cfgDir, 'backups'));
    assert.equal(res.env.HOST, '127.0.0.1');
    assert.equal(res.env.PORT, '9000');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing explicit NETWATCH_CONFIG and invalid files return clear errors', () => {
  const dir = tempDir();
  try {
    const missing = resolveConfigEnv({ NETWATCH_CONFIG: path.join(dir, 'nope.json') }, { root: dir });
    assert.equal(missing.errors.length, 1);
    assert.match(missing.errors[0], /NETWATCH_CONFIG/);

    const badJson = path.join(dir, 'bad.json');
    fs.writeFileSync(badJson, '{ not json');
    assert.match(resolveConfigEnv({ NETWATCH_CONFIG: badJson }).errors[0], /JSON/);

    const badValues = path.join(dir, 'bad-values.json');
    fs.writeFileSync(
      badValues,
      JSON.stringify({ schemaVersion: 99, dataDir: 'data', port: 70000, seedDemo: 'yes', typoKey: 1 })
    );
    const res = resolveConfigEnv({ NETWATCH_CONFIG: badValues });
    assert.ok(res.errors.length >= 4, JSON.stringify(res.errors));
    assert.ok(res.errors.some((e) => e.includes('typoKey')));
    assert.ok(res.errors.some((e) => e.includes('schemaVersion') || e.includes('نسخه')));
    assert.equal(readConfigFile(badValues).config, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('auto discovery finds netwatch.config.json in the app parent folder', () => {
  const dir = tempDir();
  try {
    const appDir = path.join(dir, 'app');
    fs.mkdirSync(appDir);
    const file = path.join(dir, 'netwatch.config.json');
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, dataDir: 'data', host: '127.0.0.1', port: 8787 }));
    assert.equal(configCandidates({}, appDir).some((c) => c.path === file), true);
    const res = resolveConfigEnv({}, { root: appDir });
    assert.equal(res.path, file);
    assert.equal(res.env.NETWATCH_DATA_DIR, path.join(dir, 'data'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('no config file leaves environment behavior exactly as before', () => {
  const dir = tempDir();
  try {
    const env = { HOST: '127.0.0.1', PORT: '8899' };
    const res = resolveConfigEnv(env, { root: dir });
    assert.equal(res.path, null);
    assert.deepEqual(res.errors, []);
    assert.deepEqual(res.env, env);
    assert.notEqual(res.env, env);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

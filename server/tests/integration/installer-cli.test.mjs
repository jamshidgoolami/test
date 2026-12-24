/** آزمون حالت بدون رابط (Unattended) با رمز از stdin روی بستهٔ آزمایشی */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { requestGracefulStop } from '../../../installer/core/process.mjs';
import { freePort } from '../helpers.mjs';
import { cleanupDir, makeFixtureBundle, tempDir, ROOT, TEST_INSTALL_ADMIN } from '../installer-fixture.mjs';

function runCli(bundleDir, answersFile, stdin = '') {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['installer/cli.mjs', '--unattended', answersFile], {
      cwd: ROOT,
      env: { ...process.env, NETWATCH_BUNDLE_DIR: bundleDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

test('unattended CLI installs with password from stdin and updates with a new bundle', async () => {
  const root = tempDir('cli');
  const bundles = path.join(root, 'bundles');
  fs.mkdirSync(bundles);
  const b1 = makeFixtureBundle(bundles, { version: '1.0.0', withTls: false });
  const b2 = makeFixtureBundle(bundles, { version: '2.0.0', withTls: false });
  const metaDir = path.join(root, 'meta');
  const installDir = path.join(root, 'install');
  const dataDir = path.join(root, 'data');
  const answersInstall = path.join(root, 'answers-install.json');
  const answersUpdate = path.join(root, 'answers-update.json');
  const port = await freePort();
  try {
    fs.writeFileSync(
      answersInstall,
      JSON.stringify({
        metaDir,
        runtimeExe: process.execPath,
        action: 'install',
        params: {
          installDir,
          dataDir,
          host: '127.0.0.1',
          port,
          httpPort: 0,
          adminCidrs: '',
          seedDemo: false,
          useTls: false,
          firewall: false,
          trustCa: false,
          admin: { username: 'admin', displayName: 'مدیر آزمون' },
        },
      })
    );
    const install = await runCli(b1, answersInstall, JSON.stringify({ password: TEST_INSTALL_ADMIN.password }));
    assert.equal(install.code, 0, install.stdout + install.stderr);
    const last = JSON.parse(install.stdout.trim().split('\n').pop());
    assert.equal(last.ok, true);
    assert.equal(last.action, 'install');
    assert.equal(last.result.version, '1.0.0');
    assert.equal(install.stdout.includes(TEST_INSTALL_ADMIN.password), false, 'password must never be printed');
    assert.equal(install.stderr.includes(TEST_INSTALL_ADMIN.password), false);
    assert.equal(fs.existsSync(path.join(installDir, 'netwatch.config.json')), true);
    assert.equal(fs.existsSync(path.join(installDir, 'app', 'package.json')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'users.json')), true);

    fs.writeFileSync(answersUpdate, JSON.stringify({ metaDir, runtimeExe: process.execPath, action: 'update', params: { installDir } }));
    const update = await runCli(b2, answersUpdate);
    assert.equal(update.code, 0, update.stdout + update.stderr);
    const up = JSON.parse(update.stdout.trim().split('\n').pop());
    assert.equal(up.ok, true);
    assert.equal(up.result.fromVersion, '1.0.0');
    assert.equal(up.result.toVersion, '2.0.0');
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'app', 'package.json'), 'utf8')).version, '2.0.0');

    // بستهٔ ناقص/پاسخ نامعتبر باید کد خروج غیرصفر بدهد
    const bad = await runCli(b2, path.join(root, 'does-not-exist.json'));
    assert.notEqual(bad.code, 0);
  } finally {
    await requestGracefulStop({ dataDir, timeoutMs: 8000 }).catch(() => {});
    cleanupDir(root);
  }
});

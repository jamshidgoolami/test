/** آزمون ساخت CA/گواهی خالص Node (بدون نیاز به OpenSSL برای اجرا). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { generateCertificates, inspectTlsDir, certificateCoversName } from '../../tls-certs.js';

const openssl = spawnSync('openssl', ['version'], { encoding: 'utf8' }).status === 0;

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'netwatch-tls-pure-'));
}

test('generates a CA and server certificate with correct SANs, chain and permissions', async () => {
  const dir = tempDir();
  try {
    const meta = await generateCertificates({ hosts: ['192.168.50.10', 'netwatch.local'], outDir: dir });
    for (const f of ['ca.crt', 'ca.key', 'server.crt', 'server.key']) {
      assert.ok(fs.existsSync(path.join(dir, f)), `${f} must exist`);
    }
    if (process.platform !== 'win32') {
      for (const f of ['ca.key', 'server.key']) {
        assert.equal(fs.statSync(path.join(dir, f)).mode & 0o777, 0o600);
      }
    }
    const check = inspectTlsDir(dir);
    assert.equal(check.ok, true, JSON.stringify(check.errors));
    for (const n of ['localhost', '127.0.0.1', '192.168.50.10', 'netwatch.local']) {
      assert.ok(check.names.includes(n), `SAN must include ${n}: ${check.names.join(', ')}`);
      assert.equal(certificateCoversName(path.join(dir, 'server.crt'), n), true, `covers ${n}`);
    }
    assert.equal(certificateCoversName(path.join(dir, 'server.crt'), 'other.example'), false);
    assert.equal(check.ok, true);
    const caCert = new crypto.X509Certificate(fs.readFileSync(path.join(dir, 'ca.crt')));
    const serverCert = new crypto.X509Certificate(fs.readFileSync(path.join(dir, 'server.crt')));
    assert.equal(caCert.ca, true);
    assert.equal(serverCert.ca, false);
    assert.equal(serverCert.verify(caCert.publicKey), true);
    assert.equal(serverCert.checkIssued(caCert), true);
    // اعتبار گواهی سرور نباید بیش از ۳۹۷ روز باشد
    const days = (Date.parse(serverCert.validTo) - Date.parse(serverCert.validFrom)) / 86400000;
    assert.ok(days <= 397.1 && days >= 396, `validity days=${days}`);
    assert.equal(meta.reusedCa, false);
    if (openssl) {
      const verify = spawnSync('openssl', ['verify', '-CAfile', path.join(dir, 'ca.crt'), path.join(dir, 'server.crt')], {
        encoding: 'utf8',
      });
      assert.equal(verify.status, 0, verify.stdout + verify.stderr);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--force renewal keeps the CA and --new-ca replaces it', async () => {
  const dir = tempDir();
  try {
    const first = await generateCertificates({ hosts: ['netwatch.local'], outDir: dir });
    await assert.rejects(() => generateCertificates({ hosts: ['netwatch.local'], outDir: dir }), /--force/);
    const renewed = await generateCertificates({ hosts: ['netwatch.local', '10.0.0.5'], outDir: dir, force: true });
    assert.equal(renewed.reusedCa, true);
    assert.equal(renewed.caFingerprint256, first.caFingerprint256, 'CA must stay the same on renewal');
    assert.notEqual(renewed.serverFingerprint256, first.serverFingerprint256);
    const check = inspectTlsDir(dir);
    assert.equal(check.ok, true);
    assert.ok(check.names.includes('10.0.0.5'));
    const fresh = await generateCertificates({ hosts: ['netwatch.local'], outDir: dir, newCa: true });
    assert.equal(fresh.reusedCa, false);
    assert.notEqual(fresh.caFingerprint256, first.caFingerprint256);
    assert.equal(inspectTlsDir(dir).ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects invalid names and supports the JSON CLI output', async () => {
  const dir = tempDir();
  try {
    await assert.rejects(() => generateCertificates({ hosts: ['bad name!'], outDir: dir }), /نامعتبر/);
    const cli = spawnSync(
      process.execPath,
      ['server/scripts/tls-setup.mjs', '--json', '--out', dir, '10.1.2.3'],
      { cwd: path.resolve(process.cwd()), encoding: 'utf8' }
    );
    assert.equal(cli.status, 0, cli.stderr);
    const parsed = JSON.parse(cli.stdout.trim().split('\n').pop());
    assert.equal(parsed.ok, true);
    assert.ok(parsed.names.includes('10.1.2.3'));
    assert.ok(parsed.caFingerprint256);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

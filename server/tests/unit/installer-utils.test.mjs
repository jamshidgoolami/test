/** آزمون واحد ابزارهای خالص هستهٔ نصب‌کننده */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { buildManifest, verifyManifest, writeManifest } from '../../../installer/core/manifest.mjs';
import { checkPort, findFreePort } from '../../../installer/core/ports.mjs';
import { buildUrls, certificateNames } from '../../../installer/core/network.mjs';
import { buildFirewallOps, firewallRuleName } from '../../../installer/core/platform.mjs';
import { buildStoredConfig, resolveConfig, validateConfig } from '../../../installer/core/config.mjs';
import { redact, assertSafeDir } from '../../../installer/core/util.mjs';

function tempDir(tag = 'inst-util') {
  return fs.mkdtempSync(path.join(os.tmpdir(), `netwatch-${tag}-`));
}

test('manifest build/verify detects a modified or missing file', () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, 'app'));
    fs.writeFileSync(path.join(dir, 'app', 'a.txt'), 'hello');
    fs.writeFileSync(path.join(dir, 'app', 'b.txt'), 'world');
    const manifest = writeManifest(dir, { meta: { name: 'netwatch', version: '9.9.9' } });
    assert.equal(manifest.files.length, 2);
    assert.equal(verifyManifest(dir).ok, true);

    fs.writeFileSync(path.join(dir, 'app', 'a.txt'), 'HELL0'); // same length, different SHA-256
    const bad = verifyManifest(dir);
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => e.includes('SHA-256')));

    fs.rmSync(path.join(dir, 'app', 'b.txt'));
    const missing = verifyManifest(dir);
    assert.equal(missing.ok, false);
    assert.ok(missing.errors.some((e) => e.includes('پیدا نشد')));

    const noManifest = tempDir('inst-nomanifest');
    try {
      assert.equal(verifyManifest(noManifest).ok, false);
      assert.equal(verifyManifest(noManifest, { requireManifest: false }).ok, true);
    } finally {
      fs.rmSync(noManifest, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('manifest rejects path traversal entries', () => {
  const dir = tempDir();
  try {
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ files: [{ path: '../outside', size: 1, sha256: 'x' }] }));
    const r = verifyManifest(dir);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes('نامعتبر')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPort reports occupied ports and findFreePort picks an available one', async () => {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  try {
    const occupied = await checkPort({ host: '127.0.0.1', port });
    assert.equal(occupied.ok, false);
    assert.equal(occupied.code, 'EADDRINUSE');
    const free = await findFreePort({ host: '127.0.0.1', start: port + 1, tries: 20 });
    assert.ok(free && free !== port);
    assert.equal((await checkPort({ host: '127.0.0.1', port: free })).ok, true);
    assert.equal((await checkPort({ host: '127.0.0.1', port: 70000 })).code, 'BAD_PORT');
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('network helpers build local, LAN and redirect URLs and certificate names', () => {
  const lan = [{ iface: 'eth0', address: '192.168.10.20' }];
  const urls = buildUrls({ host: '0.0.0.0', port: 8787, httpPort: 80, tls: true, lan });
  assert.equal(urls.localUrl, 'https://localhost:8787');
  assert.deepEqual(urls.lanUrls, ['https://192.168.10.20:8787']);
  assert.equal(urls.redirectUrl, 'http://localhost');
  const names = certificateNames({ host: '0.0.0.0', extra: ['netwatch.local'], lan });
  for (const n of ['localhost', '127.0.0.1', '::1', '192.168.10.20', 'netwatch.local']) {
    assert.ok(names.includes(n), `missing ${n}`);
  }
  // طبق طرح، IPهای فعال شبکه همیشه در گواهی می‌آیند تا تغییر آدرس بعدی بدون تمدید ممکن باشد
  const localOnly = certificateNames({ host: '127.0.0.1', extra: [], lan });
  assert.equal(localOnly.includes('192.168.10.20'), true);
  const withoutLan = certificateNames({ host: '127.0.0.1', extra: [], lan: [] });
  assert.equal(withoutLan.includes('192.168.10.20'), false);
});

test('Windows firewall helpers produce fixed, whitelisted operations', () => {
  const name = firewallRuleName(8787);
  assert.equal(name, 'NetWatch TCP 8787');
  const ops = buildFirewallOps({ ports: [8787, 80], removePorts: [8788] });
  assert.deepEqual(ops[0], { type: 'firewall-remove', name: 'NetWatch TCP 8788' });
  assert.deepEqual(ops[1], {
    type: 'firewall-add',
    name: 'NetWatch TCP 8787',
    port: 8787,
    profiles: 'Private,Domain',
    remote: 'LocalSubnet',
  });
  assert.equal(ops[2].port, 80);
  assert.equal(ops.some((o) => o.type === 'exec' || o.type === 'shell'), false);
});

test('installer config stores paths relative to install root and validates input', () => {
  const dir = tempDir();
  try {
    const raw = buildStoredConfig(dir, {
      dataDir: path.join(dir, 'data'),
      tlsDir: path.join(dir, 'certs'),
      host: '0.0.0.0',
      port: 8787,
      httpPort: 0,
      adminCidrs: '',
      seedDemo: false,
    });
    assert.equal(raw.dataDir, 'data');
    assert.equal(raw.tlsDir, 'certs');
    assert.deepEqual(validateConfig(raw), []);
    const resolved = resolveConfig(dir, raw);
    assert.equal(resolved.dataDir, path.join(dir, 'data'));
    assert.equal(resolved.tlsEnabled, true);
    assert.equal(resolved.host, '0.0.0.0');

    const outside = path.resolve(dir, '..', 'elsewhere-data');
    const rawOut = buildStoredConfig(dir, { dataDir: outside, tlsDir: '', host: '127.0.0.1', port: 8787 });
    assert.equal(rawOut.dataDir, outside);
    assert.equal(rawOut.tlsDir, '');
    assert.ok(validateConfig({ ...raw, host: 'bad host!' }).length >= 1);
    assert.ok(validateConfig({ ...raw, port: 0 }).length >= 1);
    assert.throws(() => assertSafeDir(path.parse(dir).root, 'مسیر'), /ریشه/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('redact removes passwords/tokens from logged objects', () => {
  const out = redact({ admin: { username: 'admin', password: 'secret' }, nested: { token: 'abc', ok: 1 }, installDir: '/x' });
  assert.equal(out.admin.password, '[redacted]');
  assert.equal(out.nested.token, '[redacted]');
  assert.equal(out.admin.username, 'admin');
  assert.equal(out.installDir, '/x');
  assert.equal(JSON.stringify(out).includes('secret'), false);
});

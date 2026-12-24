/** Helper for installer tests: build temporary fixture bundles and fake platforms. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
const FIXTURE_APP = path.join(HERE, 'fixtures', 'installer-bundle', 'app');

export function tempDir(tag = 'installer') {
  return fs.mkdtempSync(path.join(os.tmpdir(), `netwatch-${tag}-`));
}

export function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* بی‌اثر */
  }
}

/**
 * ساخت بستهٔ آزمایشی با نسخهٔ دلخواه. اگر withTls باشد، اسکریپت واقعی
 * tls-setup و tls-certs (بدون OpenSSL) و لینک node_modules برای resolve
 * پکیج @peculiar/x509 اضافه می‌شود.
 */
export function makeFixtureBundle(parentDir, { version = '1.0.0', name = null, withTls = false, manifest = true } = {}) {
  const dir = path.join(parentDir, name || `bundle-${version}`);
  const appDir = path.join(dir, 'app');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(FIXTURE_APP, appDir, { recursive: true });
  const pkgFile = path.join(appDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  pkg.version = version;
  fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
  if (withTls) {
    fs.copyFileSync(path.join(ROOT, 'server', 'tls-certs.js'), path.join(appDir, 'server', 'tls-certs.js'));
    fs.copyFileSync(path.join(ROOT, 'server', 'scripts', 'tls-setup.mjs'), path.join(appDir, 'server', 'scripts', 'tls-setup.mjs'));
    const link = path.join(appDir, 'node_modules');
    if (!fs.existsSync(link)) {
      fs.symlinkSync(path.join(ROOT, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');
    }
  }
  if (manifest) {
    // manifest ساده برای همهٔ فایل‌های بسته (بعد از افزودن فایل‌ها)
    const files = [];
    const walk = (d, base) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.isSymbolicLink()) continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full, base);
        else if (e.isFile()) {
          files.push({
            path: path.relative(base, full).split(path.sep).join('/'),
            size: fs.statSync(full).size,
            sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'),
          });
        }
      }
    };
    walk(dir, dir);
    fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify({ schemaVersion: 1, name: 'fixture', version, files }, null, 2)}\n`);
  }
  return dir;
}

export const TEST_INSTALL_ADMIN = { username: 'admin', password: 'Strong-Admin-Pass-1!', displayName: 'مدیر آزمون' };

export function waitForExit(child, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve(child?.exitCode ?? null);
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* بی‌اثر */
      }
      resolve(null);
    }, timeoutMs);
    child.once('exit', (code) => {
      clearTimeout(t);
      resolve(code);
    });
  });
}

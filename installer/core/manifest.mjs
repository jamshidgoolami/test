/** Manifest و بررسی SHA-256 فایل‌های بستهٔ نصب */
import fs from 'node:fs';
import path from 'node:path';
import { sha256File } from './util.mjs';

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

export function buildManifest(root, { exclude = [], meta = {} } = {}) {
  const base = path.resolve(root);
  const skip = new Set([...exclude, 'manifest.json']);
  const files = walk(base).filter((rel) => !skip.has(rel) && ![...skip].some((s) => rel === s || rel.startsWith(`${s}/`)));
  return {
    schemaVersion: 1,
    ...meta,
    createdAt: new Date().toISOString(),
    files: files.map((rel) => {
      const full = path.join(base, rel);
      return { path: rel, size: fs.statSync(full).size, sha256: sha256File(full) };
    }),
  };
}

export function writeManifest(root, options = {}) {
  const manifest = buildManifest(root, options);
  fs.writeFileSync(path.join(path.resolve(root), 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

/**
 * بررسی کامل manifest: همهٔ فایل‌ها باید باشند، اندازه و SHA-256 بخوانند.
 * فایل‌های اضافه (خارج از manifest) نادیده گرفته می‌شوند؛ نصب‌کننده فقط
 * فایل‌های manifest را کپی می‌کند.
 */
export function verifyManifest(root, { requireManifest = true } = {}) {
  const base = path.resolve(root);
  const manifestPath = path.join(base, 'manifest.json');
  const errors = [];
  if (!fs.existsSync(manifestPath)) {
    return { ok: !requireManifest, errors: requireManifest ? ['فایل manifest.json در بسته پیدا نشد.'] : [], manifest: null };
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    return { ok: false, errors: [`manifest.json نامعتبر است: ${e.message}`], manifest: null };
  }
  if (!manifest || !Array.isArray(manifest.files)) return { ok: false, errors: ['ساختار manifest نامعتبر است.'], manifest };
  const normalize = (rel) => String(rel).replace(/\\/g, '/');
  for (const item of manifest.files) {
    const rel = normalize(item?.path || '');
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..') || rel.includes(':')) {
      errors.push(`مسیر نامعتبر در manifest: ${rel}`);
      continue;
    }
    const full = path.join(base, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      errors.push(`فایل بسته پیدا نشد: ${rel}`);
      continue;
    }
    const st = fs.statSync(full);
    if (Number(item.size) !== st.size) {
      errors.push(`اندازهٔ فایل با manifest نمی‌خواند: ${rel}`);
      continue;
    }
    if (sha256File(full) !== item.sha256) errors.push(`SHA-256 فایل با manifest نمی‌خواند: ${rel}`);
  }
  return { ok: errors.length === 0, errors, manifest, count: manifest.files.length };
}

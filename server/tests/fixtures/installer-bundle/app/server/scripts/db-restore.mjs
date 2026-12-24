#!/usr/bin/env node
/** Minimal fixture restore tool. */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const source = args.find((a) => !a.startsWith('--'));
if (!source) {
  console.error(JSON.stringify({ ok: false, error: 'no source' }));
  process.exit(2);
}
const cfgPath = process.env.NETWATCH_CONFIG;
let cfg = null;
let cfgDir = process.cwd();
try {
  cfg = JSON.parse(fs.readFileSync(path.resolve(cfgPath), 'utf8'));
  cfgDir = path.dirname(path.resolve(cfgPath));
} catch {
  cfg = null;
}
const dataDir =
  process.env.NETWATCH_DATA_DIR || (cfg ? (path.isAbsolute(cfg.dataDir) ? cfg.dataDir : path.resolve(cfgDir, cfg.dataDir)) : path.join(cfgDir, 'data'));
const dbFile = process.env.NETWATCH_DB || path.join(dataDir, 'netwatch.db');
const srcDb = fs.existsSync(path.join(path.resolve(source), 'netwatch.db'))
  ? path.join(path.resolve(source), 'netwatch.db')
  : path.resolve(source);
if (!fs.existsSync(srcDb)) {
  console.error(JSON.stringify({ ok: false, error: 'backup db missing' }));
  process.exit(1);
}
fs.copyFileSync(srcDb, dbFile);
console.log(JSON.stringify({ ok: true, restored: dbFile }));

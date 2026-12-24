#!/usr/bin/env node
/** Minimal fixture backup tool: copies netwatch.db into data/backups and reports JSON. */
import fs from 'node:fs';
import path from 'node:path';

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
if (!fs.existsSync(dbFile)) {
  console.error(JSON.stringify({ ok: false, error: 'no database' }));
  process.exit(1);
}
const name = `fixture-${Date.now()}`;
const dir = path.join(dataDir, 'backups', name);
fs.mkdirSync(dir, { recursive: true });
const copy = path.join(dir, 'netwatch.db');
fs.copyFileSync(dbFile, copy);
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ name, db: { size: fs.statSync(copy).size } }, null, 2));
console.log(JSON.stringify({ ok: true, name, dir, dbBytes: fs.statSync(copy).size }));

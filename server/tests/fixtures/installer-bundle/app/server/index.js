/**
 * Fixture installable app for installer tests (NOT the real NetWatch server).
 * Reads netwatch.config.json like the real app, serves /health, simulates a DB
 * file, and exposes the loopback control listener used for graceful stop.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
const cfgPath = process.env.NETWATCH_CONFIG;
if (!cfgPath) {
  console.error('NETWATCH_CONFIG missing');
  process.exit(2);
}
const cfgDir = path.dirname(path.resolve(cfgPath));
const cfg = JSON.parse(fs.readFileSync(path.resolve(cfgPath), 'utf8'));
const resolveIn = (v, fb) => {
  const s = String(v ?? fb ?? '').trim();
  if (!s) return '';
  return path.isAbsolute(s) ? path.normalize(s) : path.resolve(cfgDir, s);
};
const dataDir = resolveIn(cfg.dataDir, 'data');
const tlsDir = resolveIn(cfg.tlsDir, '');
fs.mkdirSync(dataDir, { recursive: true });

// شبیه‌سازی Migration: نسخهٔ تازه فایل داده را تغییر می‌دهد
const dbFile = path.join(dataDir, 'netwatch.db');
let db = {};
try {
  db = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
} catch {
  db = { createdBy: pkg.version };
}
db.lastStartedBy = pkg.version;
db.starts = Number(db.starts || 0) + 1;
fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));

const handler = (req, res) => {
  if (req.url === '/health') {
    const body = JSON.stringify({ ok: true, status: 'ok', ts: Date.now() });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(body);
  }
  if (req.url === '/__version') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ version: pkg.version, dataDir }));
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
};

let server;
if (tlsDir) {
  server = https.createServer(
    {
      key: fs.readFileSync(path.join(tlsDir, 'server.key')),
      cert: fs.readFileSync(path.join(tlsDir, 'server.crt')),
    },
    handler
  );
} else {
  server = http.createServer(handler);
}

const host = String(cfg.host || '127.0.0.1');
const port = Number(cfg.port);
const token = crypto.randomBytes(32).toString('hex');
let controlServer = null;

function closeAll(code = 0) {
  try {
    controlServer?.close();
  } catch {}
  try {
    fs.rmSync(path.join(dataDir, 'runtime', 'control.json'), { force: true });
  } catch {}
  try {
    server.close();
  } catch {}
  setTimeout(() => process.exit(code), 30);
}

server.listen(port, host, () => {
  const actualPort = server.address().port;
  controlServer = http.createServer((req, res) => {
    if (req.headers['x-netwatch-control'] !== token) {
      res.writeHead(401);
      return res.end('no');
    }
    if (req.method === 'GET' && req.url === '/ping') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, pid: process.pid, version: pkg.version }));
    }
    if (req.method === 'POST' && req.url === '/stop') {
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, stopping: true }));
      setTimeout(() => closeAll(0), 20);
      return undefined;
    }
    res.writeHead(404);
    return res.end();
  });
  controlServer.listen(0, '127.0.0.1', () => {
    const runtimeDir = path.join(dataDir, 'runtime');
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(
      path.join(runtimeDir, 'control.json'),
      JSON.stringify({
        pid: process.pid,
        port: controlServer.address().port,
        appPort: actualPort,
        token,
        version: pkg.version,
        startedAt: Date.now(),
      })
    );
  });
});

process.on('SIGTERM', () => closeAll(0));
process.on('SIGINT', () => closeAll(0));

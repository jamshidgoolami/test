/**
 * NetWatch — پل ارتباطی ماژول یادداشت‌ها
 * ----------------------------------------------------------------
 * مسیرهای /api/negar/* را به Route Handlerهای ماژول نگار (که با tsx
 * مستقیماً از سورس TypeScript اجرا می‌شوند) وصل می‌کند. ماژول نگار از
 * PGlite (PostgreSQL درون‌پردازشی) استفاده می‌کند و داده‌هایش در
 * data/notes-pg نگه داشته می‌شود.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasPermission } from '../permissions.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const routesRoot = path.resolve(here, '../notes/src/app/api');

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectRoutes(dir, prefix = '') {
  const routes = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      routes.push(...collectRoutes(full, `${prefix}/${entry.name}`));
    } else if (entry.name === 'route.ts') {
      const segments = prefix.split('/').filter(Boolean);
      const keys = [];
      const pattern = segments
        .map((segment) => {
          const dynamic = segment.match(/^\[(.+)\]$/);
          if (dynamic) {
            keys.push(dynamic[1]);
            return '([^/]+)';
          }
          return escapeRegExp(segment);
        })
        .join('/');
      routes.push({
        regex: new RegExp(`^/${pattern}/?$`),
        keys,
        file: full,
        name: prefix || '/',
      });
    }
  }
  return routes;
}

async function loadModule(route) {
  return import(`file://${route.file}`);
}

async function readRawBody(req) {
  const chunks = [];
  let total = 0;
  const maxBytes = 64 * 1024 * 1024;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const error = new Error('Request body is too large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function createRequest(req) {
  const method = String(req.method || 'GET').toUpperCase();
  const url = `http://${req.get('host') || 'localhost'}${req.originalUrl || req.url}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, String(value));
    }
  }
  if (method === 'GET' || method === 'HEAD') {
    return new Request(url, { method, headers });
  }
  const contentType = String(req.headers['content-type'] || '');
  const isJson = /^application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(contentType);
  let body;
  if (isJson) {
    // express.json() has already parsed JSON bodies for all /api routes.
    body = req.body === undefined ? '{}' : JSON.stringify(req.body);
  } else {
    body = await (req._notesRawBody || readRawBody(req));
  }
  return new Request(url, { method, headers, body });
}

async function handle(req, res) {
  const method = String(req.method || 'GET').toUpperCase();
  const pathname = (req.url || '/').split('?')[0];
  let matched = null;
  const params = {};
  for (const route of routes) {
    const match = route.regex.exec(pathname);
    if (!match) continue;
    matched = route;
    route.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(match[index + 1]);
    });
    break;
  }
  if (!matched) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
  }

  // Notes follow the main application's RBAC: viewers can read, operators can edit.
  const safe = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  const permission = safe ? 'notes:read' : 'notes:write';
  if (!req.user || !hasPermission(req.user, permission)) {
    return res.status(403).json({ error: 'شما مجوز انجام این عملیات را ندارید.' });
  }

  const mod = await loadModule(matched);
  const handler = method === 'HEAD' ? mod.GET : mod[method];
  if (typeof handler !== 'function') {
    return res.status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } });
  }
  let request;
  try {
    request = await createRequest(req);
  } catch (error) {
    return res.status(error.status || 400).json({ error: error.message || 'Bad request' });
  }
  const context = { params: Promise.resolve(params) };
  const response = await handler(request, context);
  res.status(response.status);
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    res.setHeader(key, value);
  });
  const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (setCookies.length) res.setHeader('Set-Cookie', setCookies);
  if (method === 'HEAD' || !response.body) {
    return res.end();
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return res.send(buffer);
}

let routes = [];
let initPromise = null;

function initialize() {
  if (!initPromise) {
    initPromise = (async () => {
      const { register } = await import('tsx/esm/api');
      register();
      routes = collectRoutes(routesRoot);
    })();
  }
  return initPromise;
}

export default function notesRouter(req, res, next) {
  // Capture multipart upload streams immediately (before the tsx loader awaits),
  // because the global idle-body guard also listens to "data" events.
  if (
    String(req.method || 'GET').toUpperCase() !== 'GET' &&
    !/^application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(String(req.headers['content-type'] || '')) &&
    req.readable !== false
  ) {
    const chunks = [];
    let total = 0;
    const onData = (chunk) => {
      total += chunk.length;
      chunks.push(chunk);
      if (total > 64 * 1024 * 1024) {
        req.removeListener('data', onData);
        req.destroy();
      }
    };
    req.on('data', onData);
    req._notesRawBody = new Promise((resolve, reject) => {
      const onEnd = () => {
        cleanup();
        resolve(Buffer.concat(chunks));
      };
      const onError = (error) => {
        cleanup();
        reject(error);
      };
      const cleanup = () => {
        req.removeListener('end', onEnd);
        req.removeListener('error', onError);
        req.removeListener('data', onData);
      };
      req.once('end', onEnd);
      req.once('error', onError);
    });
  }
  initialize()
    .then(() => handle(req, res))
    .catch((error) => {
      if (res.headersSent) return;
      console.error('[notes] request failed:', error);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error' } });
    });
}

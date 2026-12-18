/**
 * NetWatch — فهرست جست‌وجوی سراسری اماکن (آفلاین)
 * ----------------------------------------------------------------
 * جست‌وجوی اماکن پیش‌تر فقط از کاشی‌های نمای فعلی و از زوم ۱۴ به بعد ممکن بود.
 * این ماژول یک فهرست سبک از تمام اماکنِ نام‌دارِ فایل MBTiles می‌سازد و همان
 * فهرست را برای جست‌وجو در کل محدودهٔ نقشه به کار می‌برد؛ هیچ درخواست شبکه‌ای
 * بیرون از سرور لازم نیست.
 *
 * • فهرست در پس‌زمینه (Worker Thread) ساخته می‌شود و با تغییر فایل نقشه
 *   خودبه‌خود بی‌اعتبار می‌شود (mtime/اندازه).
 * • فایل فهرست کنار کاشی‌ها ذخیره می‌شود، اما فایل MBTiles هرگز تغییر نمی‌کند.
 * • ساخت هم‌زمان برای یک فایل چند بار اجرا نمی‌شود؛ درخواست‌های موازی منتظر
 *   همان ساخت می‌مانند.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { MBTILES_DIR } from './db-constants.js';
import { runJob } from './jobs.js';
import { normalizePoiName, POI_INDEX_VERSION } from './poi-build.js';

const CACHE_DIR = path.join(MBTILES_DIR, '.poi-cache');
const BUILD_TIMEOUT_MS = 600000;

function safeFileName(fileName) {
  const safe = path.basename(String(fileName || ''));
  if (!safe || safe !== String(fileName) || !/\.mbtiles$/i.test(safe)) return null;
  return safe;
}

/** مسیر فهرست برای یک فایل نقشه (در صورت نام نامعتبر null). */
export function poiIndexPath(fileName) {
  const safe = safeFileName(fileName);
  return safe ? path.join(CACHE_DIR, `${safe}.poi.db`) : null;
}

function readMeta(db) {
  const meta = {};
  try {
    for (const row of db.prepare('SELECT key, value FROM meta').all()) meta[row.key] = row.value;
  } catch {
    return null;
  }
  return meta;
}

/**
 * وضعیت فهرست: آماده بودن، تعداد اماکن و زوم مبنا.
 * آماده یعنی فایل فهرست وجود دارد و با نسخهٔ فعلی و همان فایل نقشه ساخته شده.
 */
export function poiIndexStatus(fileName) {
  const safe = safeFileName(fileName);
  if (!safe) return { ready: false, count: 0, zoom: null };
  const sourcePath = path.join(MBTILES_DIR, safe);
  const cachePath = poiIndexPath(safe);
  if (!cachePath || !fs.existsSync(sourcePath) || !fs.existsSync(cachePath)) {
    return { ready: false, count: 0, zoom: null };
  }
  let db = null;
  try {
    const stat = fs.statSync(sourcePath);
    db = new DatabaseSync(cachePath, { readOnly: true });
    const meta = readMeta(db);
    if (!meta) return { ready: false, count: 0, zoom: null };
    const ready =
      Number(meta.version) === POI_INDEX_VERSION &&
      Number(meta.mtime) === stat.mtimeMs &&
      Number(meta.size) === stat.size;
    return {
      ready,
      count: Number(meta.count) || 0,
      zoom: meta.zoom ? Number(meta.zoom) : null,
      builtAt: Number(meta.builtAt) || null,
    };
  } catch {
    return { ready: false, count: 0, zoom: null };
  } finally {
    try {
      db?.close();
    } catch {
      /* بی‌اثر */
    }
  }
}

const pending = new Map(); // fileName -> Promise<status>

/**
 * اطمینان از آماده بودن فهرست؛ اگر نباشد یک‌بار در Worker ساخته می‌شود.
 * خطای ساخت به فراخوان برگردانده می‌شود تا پیام روشن به کاربر نشان داده شود.
 */
export function ensurePoiIndex(fileName) {
  const safe = safeFileName(fileName);
  if (!safe) return Promise.reject(new Error('نام فایل نقشه نامعتبر است.'));
  const status = poiIndexStatus(safe);
  if (status.ready) return Promise.resolve(status);
  const inFlight = pending.get(safe);
  if (inFlight) return inFlight;

  const job = (async () => {
    const cachePath = poiIndexPath(safe);
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const tmpPath = `${cachePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await runJob(
        'poiIndex',
        { filePath: path.join(MBTILES_DIR, safe), outPath: tmpPath },
        { timeoutMs: BUILD_TIMEOUT_MS }
      );
      // جایگزینی اتمیک: خوانندهٔ فهرست هرگز نسخهٔ نیمه‌ساخته نمی‌بیند.
      fs.renameSync(tmpPath, cachePath);
      const next = poiIndexStatus(safe);
      if (!next.ready) throw new Error('فهرست اماکن ساخته شد اما معتبر نیست.');
      return next;
    } finally {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        /* فایل موقت وجود ندارد */
      }
      pending.delete(safe);
    }
  })();
  pending.set(safe, job);
  return job;
}

const readers = new Map(); // fileName -> { db, mtimeMs }

function openReader(fileName) {
  const safe = safeFileName(fileName);
  if (!safe) return null;
  const cachePath = poiIndexPath(safe);
  const sourcePath = path.join(MBTILES_DIR, safe);
  let mtimeMs;
  try {
    mtimeMs = fs.statSync(sourcePath).mtimeMs;
  } catch {
    return null;
  }
  const cached = readers.get(safe);
  if (cached && cached.mtimeMs === mtimeMs) return cached.db;
  if (cached) {
    try {
      cached.db.close();
    } catch {
      /* بی‌اثر */
    }
    readers.delete(safe);
  }
  try {
    const db = new DatabaseSync(cachePath, { readOnly: true });
    readers.set(safe, { db, mtimeMs });
    return db;
  } catch {
    return null;
  }
}

/** بستن خواننده و حذف فهرست یک فایل (هنگام حذف فایل نقشه). */
export function forgetPoiIndex(fileName) {
  const safe = safeFileName(fileName);
  if (!safe) return;
  const cached = readers.get(safe);
  if (cached) {
    try {
      cached.db.close();
    } catch {
      /* بی‌اثر */
    }
    readers.delete(safe);
  }
  const cachePath = poiIndexPath(safe);
  if (cachePath) {
    try {
      fs.unlinkSync(cachePath);
    } catch {
      /* فهرستی وجود ندارد */
    }
  }
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * جست‌وجوی نام مکان در کل نقشه. نامِ شروع‌شده با عبارت اولویت دارد و سپس
 * نام‌های کوتاه‌تر؛ نتیجه‌ها یکتا می‌شوند تا شعبه‌های هم‌نام در یک نقطه تکرار نشوند.
 *
 * @param {string} fileName نام فایل MBTiles
 * @param {string} query عبارت جست‌وجو
 * @param {{limit?: number}} [options]
 */
export function searchPoiIndex(fileName, query, { limit = 12 } = {}) {
  const needle = normalizePoiName(query);
  if (!needle) return { items: [], total: 0 };
  const db = openReader(fileName);
  if (!db) return null;
  const found = new Map();

  // شروع با عبارت (از ایندکس استفاده می‌کند)
  try {
    const prefixRows = db
      .prepare('SELECT name, sub, cls, lat, lng FROM poi WHERE nname >= ? AND nname < ? LIMIT 200')
      .all(needle, `${needle}\uffff`);
    for (const row of prefixRows) found.set(`${row.name}|${row.lat}|${row.lng}`, row);
  } catch {
    return null;
  }

  // اگر نتیجهٔ کافی نبود، نام‌های شامل عبارت هم جست‌وجو می‌شوند.
  if (found.size < limit) {
    try {
      const containsRows = db
        .prepare("SELECT name, sub, cls, lat, lng FROM poi WHERE nname LIKE ? ESCAPE '\\' LIMIT 300")
        .all(`%${escapeLike(needle)}%`);
      for (const row of containsRows) {
        const key = `${row.name}|${row.lat}|${row.lng}`;
        if (!found.has(key)) found.set(key, row);
      }
    } catch {
      /* نتیجه‌های شروع‌با‌عبارت کافی است */
    }
  }

  const scored = [...found.values()].map((row) => {
    const nname = normalizePoiName(row.name);
    return { row, rank: nname.startsWith(needle) ? 0 : 1, length: nname.length };
  });
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.length - b.length ||
      String(a.row.name).localeCompare(String(b.row.name), 'fa')
  );
  return {
    items: scored.slice(0, Math.max(1, limit)).map(({ row }) => ({
      name: row.name,
      sub: row.sub,
      cls: row.cls,
      lat: row.lat,
      lng: row.lng,
    })),
    total: found.size,
  };
}

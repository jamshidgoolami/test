/**
 * NetWatch — ساخت فهرست جست‌وجوی اماکن از کاشی‌های برداری MBTiles
 * ----------------------------------------------------------------
 * نقشه‌های برداری نام اماکن را فقط داخل کاشی‌های همان محدوده دارند؛ برای
 * جست‌وجو در کل نقشه (بدون اینترنت) یک فهرست کوچک از تمام اماکنِ نام‌دار
 * ساخته می‌شود. ساخت فهرست در Worker Thread انجام می‌شود تا رشتهٔ اصلی سرور
 * در طول پیمایش کاشی‌ها پاسخ‌گو بماند.
 *
 * فهرست یک پایگاه‌دادهٔ SQLite کنار فایل نقشه است (نه داخل آن؛ فایل MBTiles
 * هرگز تغییر نمی‌کند) و فقط نام، دسته و مختصات را نگه می‌دارد.
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** با تغییر ساختار فهرست، نسخه بالا می‌رود تا فهرست قدیمی بازسازی شود. */
export const POI_INDEX_VERSION = 3;

/* ------------------------- خوانندهٔ کوچک MVT ------------------------- */
// کاشی برداری یک protobuf است: لایه‌ها (field 3)، هر لایه نام/کلیدها/مقدارها
// و ویژگی‌ها؛ هندسهٔ هر ویژگی به‌صورت دستورهای MoveTo/LineTo کدگذاری می‌شود.
// فقط همان بخشی خوانده می‌شود که برای فهرست اماکن لازم است.

function readVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  let byte;
  do {
    if (pos >= buf.length) throw new Error('protobuf ناقص');
    byte = buf[pos++];
    result += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if (shift > 63) throw new Error('varint نامعتبر');
  } while (byte & 0x80);
  return [result, pos];
}

function readFields(buf, visit) {
  let pos = 0;
  while (pos < buf.length) {
    let key;
    [key, pos] = readVarint(buf, pos);
    const field = key >> 3;
    const wire = key & 7;
    let value;
    if (wire === 0) {
      [value, pos] = readVarint(buf, pos);
    } else if (wire === 2) {
      let length;
      [length, pos] = readVarint(buf, pos);
      if (pos + length > buf.length) throw new Error('طول فیلد نامعتبر');
      value = buf.subarray(pos, pos + length);
      pos += length;
    } else if (wire === 5) {
      if (pos + 4 > buf.length) throw new Error('فیلد ۳۲بیتی ناقص');
      value = buf.readUInt32LE(pos);
      pos += 4;
    } else if (wire === 1) {
      if (pos + 8 > buf.length) throw new Error('فیلد ۶۴بیتی ناقص');
      value = Number(buf.readBigUInt64LE(pos));
      pos += 8;
    } else {
      throw new Error(`wire type پشتیبانی‌نشده: ${wire}`);
    }
    visit(field, wire, value);
  }
}

function decodePointGeometry(buf) {
  // دستورها: (count << 3) | command؛ ۱ = MoveTo و ۲ = LineTo. اولین نقطه
  // نمایندهٔ مکان است (برای نقطه‌ای‌ها تنها نقطه و برای محدوده‌ها اولین رأس).
  // دلتاها هم در همین بایت‌ها varint هستند و باید بدون رمزگشایی دوباره خوانده
  // شوند؛ رمزگشایی پیش‌ازموعد آن‌ها را خراب می‌کرد.
  let pos = 0;
  let x = 0;
  let y = 0;
  while (pos < buf.length) {
    let command;
    [command, pos] = readVarint(buf, pos);
    const type = command & 7;
    const count = command >> 3;
    if (type !== 1 && type !== 2) continue;
    for (let k = 0; k < count; k += 1) {
      const [dx, posX] = readVarint(buf, pos);
      const [dy] = readVarint(buf, posX);
      x += (dx >> 1) ^ -(dx & 1);
      y += (dy >> 1) ^ -(dy & 1);
      return [x, y];
    }
  }
  return null;
}

function parseValue(buf) {
  let value = null;
  readFields(buf, (field, _wire, raw) => {
    if (field === 1) value = Buffer.from(raw).toString('utf8');
    else if (value === null) value = raw;
  });
  return value;
}

function parseFeatureTags(buf, keys, values) {
  const tags = {};
  readFields(buf, (field, wire, raw) => {
    if (field !== 2 || wire !== 2) return;
    const ids = [];
    let pos = 0;
    while (pos < raw.length) {
      let id;
      [id, pos] = readVarint(raw, pos);
      ids.push(id);
    }
    for (let i = 0; i + 1 < ids.length; i += 2) {
      const key = keys[ids[i]];
      if (key) tags[key] = values[ids[i + 1]];
    }
  });
  return tags;
}

function parseFeatureGeometry(buf) {
  let geometry = null;
  readFields(buf, (field, wire, raw) => {
    if (field === 4 && wire === 2) geometry = decodePointGeometry(raw);
  });
  return geometry;
}

/**
 * یک کاشی را می‌خواند و ویژگی‌های لایهٔ «poi» را با تابع callback می‌دهد.
 * هندسهٔ محلی (۰..۴۰۹۵) و برچسب‌ها همان‌جا برگردانده می‌شوند.
 */
export function forEachPoiFeature(tileBuffer, visit) {
  const buffer =
    tileBuffer.length > 2 && tileBuffer[0] === 0x1f && tileBuffer[1] === 0x8b
      ? zlib.gunzipSync(tileBuffer)
      : tileBuffer;
  readFields(buffer, (field, wire, raw) => {
    if (field !== 3 || wire !== 2) return;
    let layerName = '';
    const features = [];
    const keys = [];
    const values = [];
    readFields(raw, (layerField, layerWire, layerValue) => {
      if (layerField === 1) layerName = Buffer.from(layerValue).toString('utf8');
      else if (layerField === 2 && layerWire === 2) features.push(layerValue);
      else if (layerField === 3) keys.push(Buffer.from(layerValue).toString('utf8'));
      else if (layerField === 4) values.push(parseValue(layerValue));
    });
    if (layerName !== 'poi') return;
    for (const feature of features) {
      // یک ویژگیٔ خراب نباید بقیهٔ اماکن همان کاشی را از دست بدهد.
      try {
        const tags = parseFeatureTags(feature, keys, values);
        const point = parseFeatureGeometry(feature);
        if (point) visit(tags, point[0], point[1]);
      } catch {
        /* ویژگی بعدی */
      }
    }
  });
}

/* --------------------------- آماده‌سازی متن --------------------------- */

/** یکسان‌سازی نام/عبارت فارسی برای جست‌وجو (ی/ك عربی، نیم‌فاصله). */
export function normalizePoiName(value) {
  return String(value ?? '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200e\u200f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fa');
}

/* ---------------------------- انتخاب زوم ---------------------------- */

function parseVectorLayers(meta) {
  if (!meta?.json) return [];
  try {
    const parsed = JSON.parse(meta.json);
    return Array.isArray(parsed?.vector_layers) ? parsed.vector_layers : [];
  } catch {
    return [];
  }
}

/**
 * زومی که فهرست از آن ساخته می‌شود.
 *
 * در فایل‌های OpenMapTiles لایهٔ poi از زوم ۱۴ پر است؛ minzoom اعلام‌شده در
 * metadata (مثلاً ۱۲) فقط چند نقطهٔ مهم را دارد و برای جست‌وجوی واقعی کافی
 * نیست. پس ۱۴ مبناست و فقط اگر فایل صراحتاً poi را از زوم بالاتری داشته باشد
 * همان زوم بالاتر (تا ۱۵) انتخاب می‌شود.
 */
export function choosePoiZoom(meta) {
  const layers = parseVectorLayers(meta);
  const poi = layers.find((layer) => String(layer?.id) === 'poi');
  const minzoom = Number(poi?.minzoom);
  if (Number.isFinite(minzoom) && minzoom > 14) return Math.min(15, Math.round(minzoom));
  return 14;
}

function readMetadata(db) {
  const meta = {};
  try {
    for (const row of db.prepare('SELECT name, value FROM metadata').all()) meta[row.name] = row.value;
  } catch {
    /* metadata اختیاری است */
  }
  return meta;
}

function zoomWithTiles(db, candidates) {
  const stmt = db.prepare('SELECT 1 AS one FROM tiles WHERE zoom_level=? LIMIT 1');
  for (const candidate of candidates) {
    if (!Number.isFinite(candidate) || candidate < 0 || candidate > 22) continue;
    try {
      if (stmt.get(candidate)) return candidate;
    } catch {
      break;
    }
  }
  return null;
}

/* ----------------------------- ساخت فهرست ----------------------------- */

/**
 * پیمایش تمام کاشی‌های لایهٔ poi و نوشتن فهرست در یک فایل SQLite تازه.
 * فایل خروجی ابتدا موقت ساخته و در فراخوان (poi-index.js) اتمیک جایگزین می‌شود.
 *
 * @param {{filePath: string, outPath: string}} input
 */
export function buildPoiIndex({ filePath, outPath }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const source = new DatabaseSync(filePath, { readOnly: true });
  let out = null;
  try {
    const meta = readMetadata(source);
    const maxzoom = Number(meta.maxzoom);
    const zoom = zoomWithTiles(source, [
      choosePoiZoom(meta),
      14,
      Number.isFinite(maxzoom) ? Math.round(maxzoom) : 14,
      13,
      12,
    ]);
    if (zoom == null) {
      out = new DatabaseSync(outPath);
      writeMeta(out, { zoom: null, count: 0, filePath, tiles: 0 });
      out.close();
      out = null;
      return { count: 0, zoom: null, tiles: 0 };
    }

    // TMS استاندارد است؛ فقط اگر metadata صراحتاً xyz اعلام کرده باشد همان ردیف.
    const declared = String(meta.scheme || meta.tile_scheme || '').toLowerCase();
    const rowIsXyz = declared.includes('xyz') || declared.includes('wgs84');

    out = new DatabaseSync(outPath);
    out.exec('PRAGMA journal_mode=OFF');
    out.exec('PRAGMA synchronous=OFF');
    out.exec(
      'CREATE TABLE poi (name TEXT NOT NULL, nname TEXT NOT NULL, sub TEXT NOT NULL, cls TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL)'
    );
    out.exec('CREATE UNIQUE INDEX poi_place ON poi(nname, lat, lng)');
    const insert = out.prepare('INSERT OR IGNORE INTO poi(name, nname, sub, cls, lat, lng) VALUES (?,?,?,?,?,?)');
    const scale = 2 ** zoom;
    let tiles = 0;
    let count = 0;

    out.exec('BEGIN');
    try {
      const rows = source
        .prepare('SELECT tile_column AS x, tile_row AS y, tile_data AS data FROM tiles WHERE zoom_level=?')
        .iterate(zoom);
      for (const row of rows) {
        tiles += 1;
        const tileX = Number(row.x);
        const storedY = Number(row.y);
        if (!Number.isInteger(tileX) || !Number.isInteger(storedY)) continue;
        const tileY = rowIsXyz ? storedY : scale - 1 - storedY;
        let buffer;
        try {
          buffer = Buffer.from(row.data);
        } catch {
          continue;
        }
        if (!buffer.length) continue;
        try {
          forEachPoiFeature(buffer, (tags, px, py) => {
            const rawName = tags['name:fa'] || tags.name || tags['name:en'] || tags['name:latin'];
            const name = String(rawName ?? '').trim();
            if (!name) return;
            const nname = normalizePoiName(name);
            if (!nname) return;
            const lng = ((tileX + px / 4096) / scale) * 360 - 180;
            const n = Math.PI * (1 - (2 * (tileY + py / 4096)) / scale);
            const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            const sub = String(tags.subclass ?? '').slice(0, 60);
            const cls = String(tags.class ?? '').slice(0, 60);
            const result = insert.run(
              name.slice(0, 160),
              nname.slice(0, 160),
              sub,
              cls,
              Math.round(lat * 100000) / 100000,
              Math.round(lng * 100000) / 100000
            );
            if (result.changes) count += 1;
          });
        } catch {
          /* کاشی خراب/ناقص از فهرست جا می‌ماند؛ بقیهٔ کاشی‌ها ادامه می‌یابند */
        }
      }
      out.exec('COMMIT');
    } catch (error) {
      try {
        out.exec('ROLLBACK');
      } catch {
        /* بی‌اثر */
      }
      throw error;
    }

    writeMeta(out, { zoom, count, filePath, tiles });
    out.close();
    out = null;
    return { count, zoom, tiles };
  } finally {
    try {
      source.close();
    } catch {
      /* بی‌اثر */
    }
    if (out) {
      try {
        out.close();
      } catch {
        /* بی‌اثر */
      }
    }
  }
}

function writeMeta(out, { zoom, count, filePath, tiles }) {
  const stat = fs.statSync(filePath);
  out.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)');
  const insert = out.prepare('INSERT INTO meta(key, value) VALUES (?,?)');
  insert.run('version', String(POI_INDEX_VERSION));
  insert.run('mtime', String(stat.mtimeMs));
  insert.run('size', String(stat.size));
  insert.run('zoom', zoom == null ? '' : String(zoom));
  insert.run('count', String(count));
  insert.run('tiles', String(tiles));
  insert.run('builtAt', String(Date.now()));
}

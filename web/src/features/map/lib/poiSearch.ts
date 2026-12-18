import { poiLabel } from './poiLabels.ts';

/**
 * جست‌وجو در میان اماکنی که همین حالا روی نقشه دیده می‌شوند.
 *
 * فهرست اماکن از لایهٔ برداری نمای فعلی می‌آید (useMapLabels)؛ این ماژول فقط
 * مقایسه و رتبه‌بندی می‌کند: نام مکان اولویت دارد، سپس نام دستهٔ آن. ورودی
 * فارسی یکسان‌سازی می‌شود تا «ك/ي» عربی و نیم‌فاصله نتیجه را از دست ندهند.
 */

export type PoiSearchItem = { name: string; cls: string; lat: number; lng: number };

/** یکسان‌سازی متن فارسی برای مقایسه (ی/ك عربی، نیم‌فاصله و فاصله‌های تکراری). */
export function normalizePoiQuery(value: string) {
  return String(value ?? '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200e\u200f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fa');
}

/**
 * ادغام نتیجه‌های چند منبع (فهرست سراسری و اماکن نمای فعلی) بدون تکرار.
 * کلید یکتایی نام + مختصات است تا شعبه‌های هم‌نام در نقطه‌های مختلف بمانند.
 */
export function mergePois(...lists: PoiSearchItem[][]): PoiSearchItem[] {
  const merged = new Map<string, PoiSearchItem>();
  for (const list of lists) {
    for (const item of list) {
      const key = `${item.name}@${item.lat.toFixed(4)},${item.lng.toFixed(4)}`;
      if (!merged.has(key)) merged.set(key, item);
    }
  }
  return [...merged.values()];
}

/** بهترین تطبیق‌ها: نامِ شروع‌شده با عبارت، سپس نام شامل عبارت، سپس دسته. */
export function searchPois(items: PoiSearchItem[], query: string, limit = 8): PoiSearchItem[] {
  const needle = normalizePoiQuery(query);
  if (!needle) return [];
  const scored: { item: PoiSearchItem; rank: number; name: string }[] = [];
  for (const item of items) {
    const name = normalizePoiQuery(item.name);
    if (!name || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
    const label = normalizePoiQuery(poiLabel(item.cls));
    let rank = -1;
    if (name.startsWith(needle)) rank = 0;
    else if (name.includes(needle)) rank = 1;
    else if (label.startsWith(needle)) rank = 2;
    else if (label.includes(needle)) rank = 3;
    if (rank < 0) continue;
    scored.push({ item, rank, name });
  }
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.name.length - b.name.length ||
      a.item.name.localeCompare(b.item.name, 'fa')
  );
  return scored.slice(0, Math.max(0, limit)).map((s) => s.item);
}

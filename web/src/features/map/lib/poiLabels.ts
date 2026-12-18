import { escapeLabel } from './mapLabels.ts';

/**
 * آیکون اماکن نقشه (لایهٔ POI کاشی برداری).
 *
 * نام اماکن از کاشیٔ آفلاین خوانده می‌شود و این ماژول دستهٔ هر مکان را به یک
 * نشان گرد با آیکون و رنگ نگاشت می‌کند؛ نام و آیکون با هم در یک عنصر رسم
 * می‌شوند تا همیشه با هم دیده و با هم مخفی شوند.
 */

export type PoiGlyph =
  | 'dot'
  | 'utensils'
  | 'burger'
  | 'coffee'
  | 'beer'
  | 'wine'
  | 'parking'
  | 'fuel'
  | 'bolt'
  | 'cart'
  | 'bag'
  | 'bread'
  | 'apple'
  | 'shirt'
  | 'flower'
  | 'book'
  | 'phone'
  | 'hammer'
  | 'scissors'
  | 'camera'
  | 'pill'
  | 'cross'
  | 'bed'
  | 'bank'
  | 'card'
  | 'cap'
  | 'tree'
  | 'worship'
  | 'shield'
  | 'flame'
  | 'mail'
  | 'film'
  | 'museum'
  | 'bus'
  | 'train'
  | 'plane'
  | 'car'
  | 'bike'
  | 'wrench'
  | 'dumbbell'
  | 'droplet'
  | 'paw'
  | 'star'
  | 'info'
  | 'store'
  | 'music'
  | 'wc';

export type PoiStyle = {
  glyph: PoiGlyph;
  color: string;
  /** کمترین زومی که این دسته در آن دیده می‌شود؛ دسته‌های مهم‌تر زودتر. */
  minZoom: number;
  /** اولویت جانمایی؛ عدد کمتر مهم‌تر است. */
  order: number;
};

/** رنگ دسته‌ها؛ شبیه نقشه‌های شناخته‌شده، هر گروه خانوادهٔ رنگی خودش را دارد. */
const COLOR = {
  transit: '#1d4ed8',
  fuel: '#047857',
  health: '#dc2626',
  money: '#0f766e',
  food: '#e8590c',
  drink: '#b45309',
  shopping: '#7c3aed',
  lodging: '#9333ea',
  education: '#2563eb',
  nature: '#15803d',
  culture: '#b45309',
  civic: '#475569',
  worship: '#6d28d9',
  service: '#0e7490',
  default: '#475569',
} as const;

/**
 * دستهٔ OMT: زیردسته (subclass) دقیق‌تر از کلاس است، اما هر دو در یک جدول
 * نگاشت می‌شوند تا فایل‌هایی که فقط یکی را دارند هم آیکون درست بگیرند.
 */
const GROUPS: { glyph: PoiGlyph; color: string; minZoom: number; order: number; classes: string[] }[] = [
  // حمل‌ونقل
  { glyph: 'train', color: COLOR.transit, minZoom: 14, order: 0, classes: ['station', 'halt', 'railway', 'train', 'tram', 'subway', 'light_rail'] },
  { glyph: 'bus', color: COLOR.transit, minZoom: 14, order: 0, classes: ['bus', 'bus_stop', 'taxi', 'ferry_terminal'] },
  { glyph: 'plane', color: COLOR.transit, minZoom: 14, order: 0, classes: ['airport', 'aerodrome'] },
  { glyph: 'fuel', color: COLOR.fuel, minZoom: 14, order: 1, classes: ['fuel', 'gas_station'] },
  { glyph: 'bolt', color: COLOR.fuel, minZoom: 14, order: 1, classes: ['charging_station', 'charging'] },
  { glyph: 'parking', color: COLOR.transit, minZoom: 14, order: 1, classes: ['parking', 'parking_garage', 'parking_entrance', 'bicycle_parking'] },
  { glyph: 'car', color: COLOR.transit, minZoom: 15, order: 4, classes: ['car', 'car_parts', 'car_rental', 'car_sharing', 'driving_school'] },
  { glyph: 'wrench', color: COLOR.transit, minZoom: 15, order: 4, classes: ['car_repair', 'tyres', 'bicycle_repair_station'] },
  { glyph: 'droplet', color: COLOR.service, minZoom: 16, order: 6, classes: ['car_wash', 'drinking_water', 'laundry', 'dry_cleaning', 'beach'] },
  { glyph: 'bike', color: COLOR.nature, minZoom: 16, order: 6, classes: ['bicycle'] },

  // درمان و ایمنی
  { glyph: 'cross', color: COLOR.health, minZoom: 14, order: 2, classes: ['hospital', 'clinic', 'doctors', 'doctor', 'health_centre'] },
  { glyph: 'pill', color: COLOR.health, minZoom: 14, order: 2, classes: ['pharmacy', 'chemist', 'dentist'] },
  { glyph: 'shield', color: COLOR.civic, minZoom: 14, order: 2, classes: ['police'] },
  { glyph: 'flame', color: COLOR.health, minZoom: 14, order: 2, classes: ['fire_station'] },

  // پول و خدمات دولتی
  { glyph: 'bank', color: COLOR.money, minZoom: 14, order: 3, classes: ['bank'] },
  { glyph: 'card', color: COLOR.money, minZoom: 15, order: 3, classes: ['atm', 'bureau_de_change'] },
  { glyph: 'mail', color: COLOR.money, minZoom: 15, order: 3, classes: ['post', 'post_office'] },
  { glyph: 'store', color: COLOR.civic, minZoom: 15, order: 3, classes: ['townhall', 'town_hall', 'government', 'public_building', 'embassy', 'courthouse', 'prison', 'military', 'community_centre', 'police_station'] },

  // غذا و نوشیدنی
  { glyph: 'utensils', color: COLOR.food, minZoom: 14, order: 4, classes: ['restaurant'] },
  { glyph: 'burger', color: COLOR.food, minZoom: 14, order: 4, classes: ['fast_food', 'food_court'] },
  { glyph: 'coffee', color: COLOR.food, minZoom: 14, order: 4, classes: ['cafe', 'coffee'] },
  { glyph: 'beer', color: COLOR.drink, minZoom: 15, order: 5, classes: ['bar', 'pub', 'beer', 'brewery', 'biergarten'] },
  { glyph: 'wine', color: COLOR.drink, minZoom: 15, order: 5, classes: ['alcohol', 'wine', 'nightclub'] },

  // خرید
  { glyph: 'cart', color: COLOR.shopping, minZoom: 14, order: 3, classes: ['supermarket', 'grocery', 'convenience', 'greengrocer', 'marketplace'] },
  { glyph: 'bag', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['shop', 'department_store', 'mall', 'variety_store', 'gift', 'jewelry'] },
  { glyph: 'bread', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['bakery', 'confectionery', 'pastry'] },
  { glyph: 'apple', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['butcher', 'deli', 'seafood', 'cheese'] },
  { glyph: 'shirt', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['clothes', 'clothing_store', 'fashion', 'shoes', 'shoe', 'tailor'] },
  { glyph: 'flower', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['florist'] },
  { glyph: 'book', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['books', 'library', 'stationery'] },
  { glyph: 'phone', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['mobile_phone', 'electronics', 'computer', 'hifi'] },
  { glyph: 'hammer', color: COLOR.shopping, minZoom: 15, order: 5, classes: ['hardware', 'doityourself'] },
  { glyph: 'scissors', color: COLOR.service, minZoom: 16, order: 6, classes: ['hairdresser', 'beauty'] },
  { glyph: 'camera', color: COLOR.service, minZoom: 16, order: 6, classes: ['photo', 'photography'] },

  // اقامت و گردشگری
  { glyph: 'bed', color: COLOR.lodging, minZoom: 14, order: 3, classes: ['hotel', 'lodging', 'hostel', 'guest_house', 'motel', 'bed'] },
  { glyph: 'info', color: COLOR.civic, minZoom: 15, order: 6, classes: ['information', 'guidepost', 'office', 'travel_agency', 'estate_agent', 'tourism'] },
  { glyph: 'museum', color: COLOR.culture, minZoom: 15, order: 6, classes: ['museum', 'art_gallery', 'artwork', 'attraction', 'monument', 'castle', 'memorial'] },
  { glyph: 'film', color: COLOR.culture, minZoom: 15, order: 6, classes: ['cinema', 'theatre', 'theater'] },
  { glyph: 'music', color: COLOR.culture, minZoom: 16, order: 6, classes: ['music', 'music_venue'] },
  { glyph: 'star', color: COLOR.culture, minZoom: 15, order: 6, classes: ['viewpoint', 'theme_park'] },
  { glyph: 'worship', color: COLOR.worship, minZoom: 15, order: 6, classes: ['place_of_worship', 'religion', 'cemetery', 'grave_yard'] },

  // آموزش
  { glyph: 'cap', color: COLOR.education, minZoom: 14, order: 4, classes: ['school', 'college', 'university', 'kindergarten'] },

  // طبیعت و ورزش
  { glyph: 'tree', color: COLOR.nature, minZoom: 14, order: 4, classes: ['park', 'garden', 'playground', 'dog_park', 'picnic_site', 'nature_reserve', 'campsite', 'camp_site'] },
  { glyph: 'dumbbell', color: COLOR.nature, minZoom: 15, order: 6, classes: ['fitness_centre', 'sports', 'sports_centre', 'gym', 'stadium', 'pitch', 'athletics', 'swimming_pool', 'water_park'] },
  { glyph: 'paw', color: COLOR.nature, minZoom: 15, order: 6, classes: ['zoo', 'veterinary', 'animal', 'pet'] },
  { glyph: 'wc', color: COLOR.service, minZoom: 16, order: 6, classes: ['toilets'] },
];

const STYLES = new Map<string, PoiStyle>();
for (const group of GROUPS) {
  const style: PoiStyle = { glyph: group.glyph, color: group.color, minZoom: group.minZoom, order: group.order };
  for (const cls of group.classes) {
    if (!STYLES.has(cls)) STYLES.set(cls, style);
  }
}

export function poiCategory(cls: string | null | undefined): PoiStyle | null {
  if (!cls) return null;
  return STYLES.get(String(cls).toLowerCase()) ?? null;
}

export function poiOrder(cls: string | null | undefined) {
  return poiCategory(cls)?.order ?? 99;
}

/** فقط دسته‌های شناخته‌شده و از زوم مشخص‌شده به بعد؛ بقیه با نزدیک‌شدن ظاهر می‌شوند. */
export function poiVisible(cls: string | null | undefined, zoom: number) {
  const style = poiCategory(cls);
  return !!style && zoom >= style.minZoom;
}

/* --------------------------- آیکون‌های SVG --------------------------- */
// مسیرهای ۲۴×۲۴ مثل آیکون‌های خطی رابط؛ بدون وابستگی به کتابخانه، تا
// برچسب‌ها همان‌جا که ساخته می‌شوند به رشتهٔ HTML تبدیل شوند.
const GLYPHS: Record<PoiGlyph, string> = {
  dot: '<circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>',
  utensils:
    '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  burger:
    '<path d="M4.5 11a7.5 7.5 0 0 1 15 0"/><path d="M3 11h18"/><path d="M4 15h16"/><path d="M4.5 15v2a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-2"/>',
  coffee:
    '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>',
  beer: '<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1Z"/><path d="M6 7 7 3h6l1 4"/>',
  wine: '<path d="M8 22h8"/><path d="M7 10h10"/><path d="M12 15v7"/><path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-5H9c-1.5 1-2 3-2 5a5 5 0 0 0 5 5Z"/>',
  parking:
    '<text x="12" y="18" text-anchor="middle" font-family="Vazirmatn, Tahoma, sans-serif" font-size="15" font-weight="800" fill="currentColor" stroke="none">P</text>',
  fuel: '<path d="M3 22h12"/><path d="M4 9h10"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2 2 2 0 0 0 2-2V9.8a2 2 0 0 0-.6-1.4L18 5"/>',
  bolt: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  bread:
    '<path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M8 6v14"/><path d="M12 6v14"/><path d="M16 6v14"/>',
  apple:
    '<path d="M12 6c-1.5-2-4-2-5.5-.5C5 7 5 10 6 12.5c.8 2 2.5 4 3.5 4 .8 0 1.5-.5 2.5-.5s1.7.5 2.5.5c1 0 2.7-2 3.5-4 1-2.5 1-5.5-.5-7C16 4 13.5 4 12 6Z"/><path d="M12 6c0-2 1-3 3-3"/>',
  shirt:
    '<path d="M20.4 3.5 16 2a4 4 0 0 1-8 0L3.6 3.5a2 2 0 0 0-1.3 2.2l.6 3.5a1 1 0 0 0 1 .8H6v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V10h2.1a1 1 0 0 0 1-.8l.6-3.5a2 2 0 0 0-1.3-2.2Z"/>',
  flower:
    '<circle cx="12" cy="12" r="2.4"/><path d="M12 2c1.7 2 1.7 5 0 7-1.7-2-1.7-5 0-7Z"/><path d="M12 22c-1.7-2-1.7-5 0-7 1.7 2 1.7 5 0 7Z"/><path d="M2 12c2-1.7 5-1.7 7 0-2 1.7-5 1.7-7 0Z"/><path d="M22 12c-2 1.7-5 1.7-7 0 2-1.7 5-1.7 7 0Z"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  phone:
    '<rect width="13" height="19" x="5.5" y="2.5" rx="2.5"/><path d="M11 18.5h2"/>',
  hammer:
    '<path d="m15 12-8.5 8.5a2.1 2.1 0 0 1-3-3L12 9"/><path d="M17.6 7.4 20 5a1 1 0 0 0 0-1.4l-1.6-1.6a1 1 0 0 0-1.4 0L14.6 4.4"/><path d="m12 9 3 3"/><path d="M14.6 4.4 12 7l3 3 2.6-2.6"/>',
  scissors:
    '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9"/><path d="M14.5 14.5 20 20"/><path d="M8.1 8.1 12 12"/>',
  camera:
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  cross: '<path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7Z" fill="currentColor" stroke="none"/>',
  bed: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  bank: '<path d="M3 22h18"/><path d="m12 2 8 5H4Z"/><path d="M6 10v8"/><path d="M10 10v8"/><path d="M14 10v8"/><path d="M18 10v8"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  cap: '<path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5"/>',
  tree: '<path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/><path d="M12 22v-3"/>',
  worship: '<path d="M12 2v6"/><path d="M9 5h6"/><path d="M5 22V12l7-4 7 4v10"/><path d="M10 22v-5h4v5"/>',
  shield:
    '<path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.7 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1Z"/>',
  flame:
    '<path d="M12 2c1 3 4 5 4 8a4 4 0 0 1-8 0c0-1.6.7-2.8 1.6-4C10.4 8 12 9 12 11c1.5-1.2 2-3 0-9Z"/><path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.5-2-5"/><path d="M5 15a7 7 0 0 0 7 7"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-9 5.7a2 2 0 0 1-2 0L2 7"/>',
  film: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
  museum:
    '<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1a1.6 1.6 0 0 1 1.7-1.7h2c3 0 5.5-2.5 5.5-5.6C22 6 17.5 2 12 2Z"/><circle cx="7.5" cy="11" r=".6" fill="currentColor"/><circle cx="12" cy="7.5" r=".6" fill="currentColor"/><circle cx="16.5" cy="9.5" r=".6" fill="currentColor"/>',
  bus: '<path d="M8 6v6"/><path d="M16 6v6"/><path d="M2 12h20"/><path d="M18 18v2"/><path d="M6 18v2"/><rect x="4" y="3" width="16" height="16" rx="2"/>',
  train: '<rect width="16" height="16" x="4" y="3" rx="2"/><path d="M4 11h16"/><path d="M12 3v8"/><path d="m8 19-2 3"/><path d="m18 22-2-3"/><path d="M8 15h.01"/><path d="M16 15h.01"/>',
  plane:
    '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  bike: '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
  wrench:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9l-3.8 3.8Z"/>',
  dumbbell:
    '<path d="m6.5 6.5 11 11"/><path d="m21 21-1-1"/><path d="m3 3 1 1"/><path d="m18 22 4-4"/><path d="m2 6 4-4"/><path d="m3 10 7-7"/><path d="m14 21 7-7"/>',
  droplet: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5S5 13 5 15a7 7 0 0 0 7 7Z"/>',
  paw: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.8 1Q6.5 17.5 4.5 16.8A3.5 3.5 0 0 1 5.5 10Z"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8l-6.2 3.3L7 14.2 2 9.3l6.9-1Z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  store: '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  wc: '<text x="12" y="15.5" text-anchor="middle" font-family="Vazirmatn, Tahoma, sans-serif" font-size="12" font-weight="800" letter-spacing="-0.8" fill="currentColor" stroke="none">WC</text>',
};

export function poiGlyphSvg(glyph: PoiGlyph) {
  return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[glyph]}</svg>`;
}

/**
 * نام فارسی دسته برای فهرست نتایج جست‌وجو؛ چند دسته که هم‌آیکون‌اند یک نام
 * کلی می‌گیرند تا کاربر بتواند با نوشتن «پارکینگ» یا «نانوایی» هم نتیجه بگیرد.
 */
const CATEGORY_LABELS: Record<PoiGlyph, string> = {
  dot: 'مکان',
  utensils: 'رستوران',
  burger: 'فست‌فود',
  coffee: 'کافه',
  beer: 'بار',
  wine: 'نوشیدنی',
  parking: 'پارکینگ',
  fuel: 'پمپ بنزین',
  bolt: 'ایستگاه شارژ',
  cart: 'سوپرمارکت',
  bag: 'فروشگاه',
  bread: 'نانوایی',
  apple: 'خواروبار',
  shirt: 'پوشاک',
  flower: 'گل‌فروشی',
  book: 'کتاب و کتابخانه',
  phone: 'موبایل و رایانه',
  hammer: 'ابزار و یراق',
  scissors: 'آرایشگاه',
  camera: 'عکاسی',
  pill: 'داروخانه',
  cross: 'درمان',
  bed: 'اقامت',
  bank: 'بانک',
  card: 'خودپرداز',
  cap: 'آموزش',
  tree: 'پارک و فضای سبز',
  worship: 'نیایشگاه',
  shield: 'پلیس',
  flame: 'آتش‌نشانی',
  mail: 'پست',
  film: 'سینما و تئاتر',
  museum: 'موزه و جاذبه',
  bus: 'ایستگاه اتوبوس',
  train: 'ایستگاه قطار',
  plane: 'فرودگاه',
  car: 'خدمات خودرو',
  bike: 'دوچرخه',
  wrench: 'تعمیرگاه',
  dumbbell: 'ورزش',
  droplet: 'خدمات',
  paw: 'حیوانات',
  star: 'چشم‌انداز',
  info: 'اطلاعات',
  store: 'اداری',
  music: 'موسیقی',
  wc: 'سرویس بهداشتی',
};

/** نام فارسی دستهٔ یک مکان؛ برای برچسب کنار نتیجهٔ جست‌وجو. */
export function poiLabel(cls: string | null | undefined) {
  const style = poiCategory(cls);
  return style ? CATEGORY_LABELS[style.glyph] : 'مکان';
}

/** آیکون و نام در یک عنصر؛ مخفی‌شدن/نمایش هر دو همیشه با هم است. */
export function poiLabelHtml(name: string, cls: string | null | undefined): string | null {
  const style = poiCategory(cls);
  if (!style) return null;
  return `<span class="nw-poi" style="--c:${style.color}"><span class="nw-poi-icon">${poiGlyphSvg(style.glyph)}</span><span class="nw-poi-name" dir="auto">${escapeLabel(name)}</span></span>`;
}

/**
 * NetWatch — ماتریس OID ماژول سوییچ
 * ----------------------------------------------------------------
 * همهٔ OIDها از MIBهای استاندارد و پایدارند تا روی هر دو خانواده (CBS350 و
 * Catalyst 9200) کار کنند. هیچ MIB اختصاصی سیسکو برای دادهٔ اصلی لازم نیست؛
 * فقط PoE و برخی دماها ممکن است روی بعضی مدل‌ها موجود نباشند و همان بخش خالی
 * می‌ماند (SNMP_NOT_SUPPORTED هرگز سوییچ را offline نمی‌کند).
 */

export const SYS = {
  descr: '1.3.6.1.2.1.1.1.0',
  objectId: '1.3.6.1.2.1.1.2.0',
  uptime: '1.3.6.1.2.1.1.3.0',
  contact: '1.3.6.1.2.1.1.4.0',
  name: '1.3.6.1.2.1.1.5.0',
  location: '1.3.6.1.2.1.1.6.0',
};

/** ستون‌های ifTable/ifXTable که به ازای هر ifIndex خوانده می‌شوند. */
export const IF = {
  descr: '1.3.6.1.2.1.2.2.1.2',
  type: '1.3.6.1.2.1.2.2.1.3',
  adminStatus: '1.3.6.1.2.1.2.2.1.7',
  operStatus: '1.3.6.1.2.1.2.2.1.8',
  inErrors: '1.3.6.1.2.1.2.2.1.14',
  inDiscards: '1.3.6.1.2.1.2.2.1.13',
  outErrors: '1.3.6.1.2.1.2.2.1.20',
  outDiscards: '1.3.6.1.2.1.2.2.1.19',
  name: '1.3.6.1.2.1.31.1.1.1.1',
  highSpeed: '1.3.6.1.2.1.31.1.1.1.15',
  alias: '1.3.6.1.2.1.31.1.1.1.18',
  hcInOctets: '1.3.6.1.2.1.31.1.1.1.6',
  hcOutOctets: '1.3.6.1.2.1.31.1.1.1.10',
  inOctets: '1.3.6.1.2.1.2.2.1.10',
  outOctets: '1.3.6.1.2.1.2.2.1.16',
};

/** BRIDGE-MIB — fallback برای FDB و نگاشت bridge-port → ifIndex. */
export const BRIDGE = {
  basePortIfIndex: '1.3.6.1.2.1.17.1.4.1.2',
  fdbPort: '1.3.6.1.2.1.17.4.3.1.2',
  fdbStatus: '1.3.6.1.2.1.17.4.3.1.3',
};

/** Q-BRIDGE-MIB — FDB واقعی به ازای VLAN. */
export const QBRIDGE = {
  fdbPort: '1.3.6.1.2.1.17.7.1.2.2.1.2',
  fdbStatus: '1.3.6.1.2.1.17.7.1.2.2.1.3',
  /** dot1qPvid.<bridgePort> */
  pvid: '1.3.6.1.2.1.17.7.1.4.5.1.1',
};

/** POWER-ETHERNET-MIB — اختیاری؛ نبودش خطا نیست. */
export const PETH = {
  portConsumption: '1.3.6.1.2.1.105.1.1.1.1.7',
  mainPower: '1.3.6.1.2.1.105.1.3.1.1.2.0',
  mainConsumption: '1.3.6.1.2.1.105.1.3.1.1.4.0',
};

/** LLDP-MIB — فقط برای پرکردن جدول همسایه؛ اختیاری و best-effort. */
export const LLDP = {
  remPortId: '1.0.8802.1.1.2.1.4.1.1.7',
  remPortDesc: '1.0.8802.1.1.2.1.4.1.1.8',
  remSysName: '1.0.8802.1.1.2.1.4.1.1.9',
  remSysDesc: '1.0.8802.1.1.2.1.4.1.1.10',
};

/** حدهای ایمنی walk (طبق طرح: سقف ۵۰۰۰ ردیف برای FDB). */
export const LIMITS = Object.freeze({
  maxRepetitions: 10,
  maxRows: 5000,
  deadlineMs: 8000,
  macWalkMs: 5000,
});

/** ifTypeهایی که پورت فیزیکی حساب می‌شوند: ethernetCsmacd و gigabitEthernet. */
export const PHYSICAL_IF_TYPES = new Set([6, 117]);

/**
 * زیرشناسه‌های یک OID را بعد از پیشوند برمی‌گرداند.
 * `suffix('1.3.6.1.2.1.2.2.1.8.7', '1.3.6.1.2.1.2.2.1.8')` → [7]
 */
export function suffixOf(oid, base) {
  const value = String(oid ?? '');
  if (!value.startsWith(`${base}.`)) return [];
  return value
    .slice(base.length + 1)
    .split('.')
    .map((part) => Number(part))
    .filter((n) => Number.isFinite(n));
}

/** ifIndex آخرین زیرشناسهٔ ستون ifTable است. */
export function ifIndexFrom(oid, base) {
  const parts = suffixOf(oid, base);
  return parts.length ? parts[0] : null;
}

/**
 * شش اکتت MAC را از زیرشناسه‌های OID جدول FDB می‌سازد.
 * خروجی: `AA:BB:CC:DD:EE:FF` یا رشتهٔ خالی.
 */
export function macFromOidSuffix(parts) {
  if (!Array.isArray(parts) || parts.length < 6) return '';
  const octets = parts.slice(-6);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return '';
  return octets.map((n) => n.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

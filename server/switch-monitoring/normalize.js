/**
 * NetWatch — نرمال‌سازی دادهٔ SNMP سوییچ
 * ----------------------------------------------------------------
 * قاعدهٔ نام (قرارداد پروژه): نام خام همیشه نگه داشته می‌شود و نام نمایشی فقط
 * پیشوند را یکدست می‌کند؛ شماره هرگز بازنویسی نمی‌شود:
 *   gi1/0/1              → Gi1/0/1
 *   GigabitEthernet1/0/1 → Gi1/0/1
 *   TenGigabitEthernet1/1/1 → Te1/1/1
 * الگوی ناشناخته دست‌نخورده برمی‌گردد تا مدل عجیب باعث حذف پورت نشود.
 */
import { PHYSICAL_IF_TYPES } from './oids.js';

const PREFIX_RULES = [
  [/^(gigabitethernet|gigabit-?ethernet|gigabitethernet|gigabit|gige|gi|g)(\d)/i, 'Gi'],
  [/^(tengigabitethernet|tengigabitethernet|tengigabit|tengige|te|t)(\d)/i, 'Te'],
  [/^(twentyfivegigabitethernet|twentyfivegigabit|twe|twe)(\d)/i, 'Twe'],
  [/^(fortygigabitethernet|fortygigabit|fge|fo)(\d)/i, 'Fo'],
  [/^(hundredgigabitethernet|hundredgigabit|hu|hge)(\d)/i, 'Hu'],
  [/^(fastethernet|fast|fa)(\d)/i, 'Fa'],
  [/^(port-?channel|po)(\d)/i, 'Po'],
];

/** نام نمایشی استاندارد؛ ورودی خالی → رشتهٔ خالی. */
export function normalizePortName(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  for (const [pattern, prefix] of PREFIX_RULES) {
    const match = value.match(pattern);
    if (match) return `${prefix}${value.slice(match[1].length).trim()}`;
  }
  return value;
}

/** نام کوتاه برای جاهای تنگ؛ اگر نام کامل ناشناخته باشد همان را برمی‌گرداند. */
export function shortPortName(name) {
  const normalized = normalizePortName(name);
  return normalized.length > 18 ? normalized : normalized;
}

/** شمارهٔ عضو استک از بخش اول نام (Gi2/0/1 → 2)؛ پیش‌فرض ۱. */
export function stackMemberOf(name) {
  const match = String(name ?? '').match(/^[A-Za-z-]+(\d+)\//);
  const member = match ? Number(match[1]) : 1;
  return Number.isInteger(member) && member >= 1 && member <= 8 ? member : 1;
}

/**
 * تفکیک مسی/SFP از نام و سرعت — نه از ifType (CBS350 بعضی uplinkها را ۱۱۷
 * گزارش می‌کند). ملاک: پیشوند Te/Twe/Fo/Hu یا سرعت ≥ ۱۰ گیگ یا برچسب SFP.
 */
export function portKindOf({ name, speedMbps } = {}) {
  const text = String(name ?? '');
  if (/^(Te|Twe|Fo|Hu)\d/i.test(normalizePortName(text))) return 'sfp';
  if (Number(speedMbps) >= 10000) return 'sfp';
  if (/sfp|uplink|combo/i.test(text)) return 'sfp';
  return 'copper';
}

/**
 * آیا این ردیف ifTable یک پورت فیزیکی است؟
 * پورت‌های مدیریتی (mgmt, Vlan, Loopback, Null, Tunnel) کنار گذاشته می‌شوند.
 */
export function isPhysicalPort({ ifType, name, descr }) {
  const text = `${name ?? ''} ${descr ?? ''}`.trim();
  // نام‌های مجازی/مدیریتی مقدم‌اند: mgmt0 در CBS350 هم ifType=6 دارد و نباید
  // به‌عنوان پورت کاربری شمرده شود.
  if (/^(vlan|loopback|null|tunnel|mgmt|management|bvi|port-channel|po)(\d|\/|\s|$)/i.test(text)) return false;
  if (PHYSICAL_IF_TYPES.has(Number(ifType))) return true;
  if (!text) return false;
  // مدل‌هایی که ifType غیراستاندارد می‌دهند: فقط اگر الگوی نام پورت فیزیکی باشد.
  return /^(gi|gigabitethernet|te|tengigabitethernet|fa|fastethernet|twe|fo)\d/i.test(text);
}

/**
 * پارس sysDescr برای مدل/فرم‌ور. هیچ‌چیز حیاتی به آن وابسته نیست؛ فقط
 * پیش‌فرض فرم است تا کاربر مدل را دستی وارد نکند.
 */
export function parseSysDescr(descr) {
  const text = String(descr ?? '').trim();
  const out = { model: '', firmware: '', hardware: '' };
  if (!text) return out;

  // Cisco IOS/IOS-XE: "Cisco IOS Software, C9200 Software (C9200-UNIVERSALK9-M), Version 17.09.04a, ..."
  const ios = text.match(/(?:Cisco IOS(?: XE)? Software,\s*([A-Z0-9-]+)[^,]*,)[^,]*Version\s+([0-9A-Za-z.()]+)/i);
  if (ios) {
    out.model = ios[1];
    out.firmware = ios[2];
    return out;
  }

  // CBS: "Cisco CBS350 Series Managed Switch, Firmware 3.2.0.94"
  const cbs = text.match(/Cisco\s+([A-Z]*\d{3,4}[A-Z0-9-]*)[^,]*,\s*Firmware\s+([0-9A-Za-z.()]+)/i);
  if (cbs) {
    out.model = cbs[1];
    out.firmware = cbs[2];
    return out;
  }

  // عمومی: اولین شناسهٔ شبیه مدل + هر "Version x"
  const genericModel = text.match(/\b(C9\d{3}[A-Z0-9-]*|CBS\d{3}[A-Z0-9-]*|SG\d{3}[A-Z0-9-]*)\b/i);
  if (genericModel) out.model = genericModel[1].toUpperCase();
  const version = text.match(/Version\s+([0-9A-Za-z.()]+)/i);
  if (version) out.firmware = version[1];
  return out;
}

/** خانوادهٔ سوییچ از sysObjectID/مدل؛ برای چیدمان و برچسب UI. */
export function familyOf({ sysObjectId, model, descr } = {}) {
  const text = `${model ?? ''} ${descr ?? ''}`.toLowerCase();
  if (/cbs|sg350|sg250/.test(text)) return 'cbs350';
  if (/c9[0-9]{3}|catalyst|ios xe|ios software/.test(text)) return 'catalyst9200';
  const oid = String(sysObjectId ?? '');
  // 1.3.6.1.4.1.9.1.2494/2675 نمونه‌های خانواده‌های سیسکو هستند؛ مدل ملاک اصلی است.
  if (oid.startsWith('1.3.6.1.4.1.9.1.')) return 'generic';
  return 'generic';
}

/** سرعت پورت از ifHighSpeed (Mbps)؛ مقدار نامعتبر → null. */
export function speedFromHighSpeed(value) {
  const speed = Number(value);
  if (!Number.isFinite(speed) || speed <= 0) return null;
  return Math.round(speed);
}

/** وضعیت ادمین/عملیاتی ifTable (1=up، 2=down، 3=testing). */
export function isUp(value) {
  return Number(value) === 1;
}

/** VLAN پیش‌فرض از dot1qPvid (map bridgePort → vlan). */
export function vlanForPort(pvidByBridgePort, bridgePort) {
  if (bridgePort === null || bridgePort === undefined) return null;
  const vlan = pvidByBridgePort?.get(Number(bridgePort));
  return Number.isFinite(vlan) && vlan > 0 ? vlan : null;
}

export const __test = { PREFIX_RULES };

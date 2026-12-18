import type {
  SwitchDetail,
  SwitchEvent,
  SwitchFamily,
  SwitchHealth,
  SwitchMacEntry,
  SwitchPort,
  SwitchPortCounts,
  SwitchPortTraffic,
  SwitchSummary,
  SwitchSystem,
} from '@/lib/types';

/**
 * دادهٔ نمایشی ماژول سوییچ
 * ----------------------------------------------------------------
 * این فایل فقط برای مرحلهٔ «طراحی رابط کاربری» است و هیچ درخواستی به سرور
 * نمی‌فرستد. همهٔ اعداد قطعی (deterministic) ساخته می‌شوند تا رفرش صفحه باعث
 * پریدن نمودارها نشود؛ تنها پنجرهٔ زمانی با گذشت دقیقه جلو می‌رود.
 *
 * با تأیید طرح، همین شکل داده از `/api/switches` و `/api/switches/:id` خوانده
 * می‌شود و این فایل حذف خواهد شد.
 */

const MINUTE = 60_000;
const HOUR = 3_600_000;

/* ------------------------------------------------------------------ */
/* ابزار قطعی                                                          */
/* ------------------------------------------------------------------ */

function mix(a: number): number {
  let x = a | 0;
  x = x ^ 61 ^ (x >>> 16);
  x = (x + (x << 3)) | 0;
  x = x ^ (x >>> 4);
  x = Math.imul(x, 0x27d4eb2d);
  x = x ^ (x >>> 15);
  return x >>> 0;
}

/** عدد شبه‌تصادفی پایدار در بازهٔ [0,1) برای سه شناسهٔ عددی */
function rand(a: number, b: number, c: number): number {
  return mix((a * 73856093) ^ (b * 19349663) ^ (c * 83492791)) / 4294967296;
}

function pick<T>(list: T[], r: number): T {
  return list[Math.floor(r * list.length) % list.length];
}

/* ------------------------------------------------------------------ */
/* مشخصات سوییچ‌های نمایشی                                             */
/* ------------------------------------------------------------------ */

interface SwitchSpec {
  name: string;
  ip: string;
  family: SwitchFamily;
  model: string;
  location: string;
  role: string;
  mgmtVlan: number;
  copper: number;
  sfp: number;
  /** چند عضو در استک؛ ۱ یعنی سوییچ مستقل */
  members: number;
}

const SPECS: SwitchSpec[] = [
  {
    name: 'CORE-SW-01',
    ip: '192.168.10.11',
    family: 'catalyst9200',
    model: 'C9200-24P',
    location: 'اتاق سرور مرکزی — رک A',
    role: 'هستهٔ شبکه',
    mgmtVlan: 99,
    copper: 24,
    sfp: 4,
    members: 1,
  },
  {
    name: 'CORE-SW-02',
    ip: '192.168.10.12',
    family: 'catalyst9200',
    model: 'C9200-48P',
    location: 'اتاق سرور مرکزی — رک A',
    role: 'هستهٔ شبکه',
    mgmtVlan: 99,
    copper: 48,
    sfp: 4,
    members: 1,
  },
  {
    name: 'DIST-SW-11',
    ip: '192.168.10.21',
    family: 'catalyst9200',
    model: 'C9200-48P',
    location: 'اتاق سرور مرکزی — رک B',
    role: 'توزیع',
    mgmtVlan: 99,
    copper: 48,
    sfp: 4,
    members: 2,
  },
  {
    name: 'DIST-SW-12',
    ip: '192.168.10.22',
    family: 'catalyst9200',
    model: 'C9200-48P',
    location: 'اتاق سرور مرکزی — رک B',
    role: 'توزیع',
    mgmtVlan: 99,
    copper: 48,
    sfp: 4,
    members: 2,
  },
  {
    name: 'FL2-SW-21',
    ip: '192.168.21.11',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'ساختمان اداری — طبقه ۲',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'FL2-SW-22',
    ip: '192.168.21.12',
    family: 'cbs350',
    model: 'CBS350-48P-4G',
    location: 'ساختمان اداری — طبقه ۲',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 48,
    sfp: 4,
    members: 1,
  },
  {
    name: 'FL3-SW-31',
    ip: '192.168.31.11',
    family: 'cbs350',
    model: 'CBS350-48P-4G',
    location: 'ساختمان اداری — طبقه ۳',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 48,
    sfp: 4,
    members: 1,
  },
  {
    name: 'FL3-SW-32',
    ip: '192.168.31.12',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'ساختمان اداری — طبقه ۳',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'FL4-SW-41',
    ip: '192.168.41.11',
    family: 'cbs350',
    model: 'CBS350-48P-4G',
    location: 'ساختمان اداری — طبقه ۴',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 48,
    sfp: 4,
    members: 1,
  },
  {
    name: 'FL5-SW-51',
    ip: '192.168.51.11',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'ساختمان اداری — طبقه ۵',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'DC-SW-61',
    ip: '192.168.61.11',
    family: 'catalyst9200',
    model: 'C9200-48P',
    location: 'دیتاسنتر شعبه — رک ۱',
    role: 'دسترسی',
    mgmtVlan: 120,
    copper: 48,
    sfp: 4,
    members: 2,
  },
  {
    name: 'DC-SW-62',
    ip: '192.168.61.12',
    family: 'catalyst9200',
    model: 'C9200-24P',
    location: 'دیتاسنتر شعبه — رک ۱',
    role: 'دسترسی',
    mgmtVlan: 120,
    copper: 24,
    sfp: 4,
    members: 1,
  },
  {
    name: 'WH-SW-71',
    ip: '192.168.71.11',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'انبار مرکزی',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'WH-SW-72',
    ip: '192.168.71.12',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'انبار مرکزی',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'LAB-SW-81',
    ip: '192.168.81.11',
    family: 'cbs350',
    model: 'CBS350-48P-4G',
    location: 'آزمایشگاه — طبقه منفی ۱',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 48,
    sfp: 4,
    members: 1,
  },
  {
    name: 'CAM-SW-91',
    ip: '192.168.91.11',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'ساختمان نگهبانی',
    role: 'دوربین‌ها',
    mgmtVlan: 130,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'CAM-SW-92',
    ip: '192.168.91.12',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'محوطهٔ پارکینگ',
    role: 'دوربین‌ها',
    mgmtVlan: 130,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'APT-SW-101',
    ip: '192.168.101.11',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'ساختمان مهمان — طبقه ۱',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'APT-SW-102',
    ip: '192.168.101.12',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'ساختمان مهمان — طبقه ۲',
    role: 'دسترسی',
    mgmtVlan: 99,
    copper: 24,
    sfp: 2,
    members: 1,
  },
  {
    name: 'EDGE-SW-111',
    ip: '192.168.111.11',
    family: 'generic',
    model: 'SG350-28',
    location: 'شعبهٔ شهرستان',
    role: 'لبه',
    mgmtVlan: 99,
    copper: 24,
    sfp: 4,
    members: 1,
  },
];

const VENDORS = [
  'Cisco Systems',
  'Intel Corporate',
  'Apple',
  'Samsung Electronics',
  'HP Inc.',
  'Dell Inc.',
  'Lenovo',
  'Axis Communications',
  'Hikvision',
  'Ubiquiti Networks',
  'TP-Link',
  'Xerox',
];

const PORT_ALIASES = [
  'اتصال به AP',
  'ورودی کاربر',
  'پرینتر شبکه',
  'دوربین مداربسته',
  'تلفن IP',
  'اتصال به سوییچ دسترسی',
  'سرور فایل',
  'کیوسک پذیرش',
  'اپراتور',
  'اتاق جلسات',
];

/* ------------------------------------------------------------------ */
/* ساخت پورت‌ها                                                        */
/* ------------------------------------------------------------------ */

interface PortName {
  name: string;
  short: string;
  kind: 'copper' | 'sfp';
  member: number;
}

function portName(spec: SwitchSpec, member: number, idx: number, kind: 'copper' | 'sfp'): PortName {
  if (spec.family === 'catalyst9200') {
    // Catalyst: Gi<member>/0/<port> برای مسی و Te<member>/1/<port> برای uplink
    return kind === 'sfp'
      ? { name: `TenGigabitEthernet${member}/1/${idx}`, short: `Te${member}/1/${idx}`, kind, member }
      : { name: `GigabitEthernet${member}/0/${idx}`, short: `Gi${member}/0/${idx}`, kind, member };
  }
  if (kind === 'sfp') {
    return { name: `Te1/0/${idx}`, short: `Te1/0/${idx}`, kind, member };
  }
  return { name: `Gi1/0/${idx}`, short: `Gi1/0/${idx}`, kind, member };
}

function buildPorts(spec: SwitchSpec, id: number): SwitchPort[] {
  const ports: SwitchPort[] = [];
  const sfpMembers = spec.sfp > 0 ? 1 : 0;
  const sfpPerMember = sfpMembers ? Math.ceil(spec.sfp / sfpMembers) : 0;
  const copperPerMember = Math.floor(spec.copper / spec.members);
  let ifIndex = 0;

  for (let member = 1; member <= spec.members; member += 1) {
    const sfpHere = member <= sfpMembers ? sfpPerMember : 0;
    const total = copperPerMember + sfpHere;

    for (let i = 0; i < total; i += 1) {
      ifIndex += 1;
      const kind: 'copper' | 'sfp' = i < copperPerMember ? 'copper' : 'sfp';
      const idx = kind === 'sfp' ? i - copperPerMember + 1 : i + 1;
      const { name, short } = portName(spec, member, idx, kind);

      const uplink = kind === 'sfp';
      const r1 = rand(id, ifIndex, 11);
      const r2 = rand(id, ifIndex, 23);
      const r3 = rand(id, ifIndex, 37);

      // دو سوییچ عمداً مشکل‌دار ساخته می‌شوند تا همهٔ رنگ‌ها در طرح دیده شود
      const troubled = id === 7 && (ifIndex === 9 || ifIndex === 17);
      const disabled = (id === 5 && ifIndex === 22) || (id === 13 && ifIndex === 24);

      const adminUp = !disabled;
      const down = troubled || (!uplink && r1 < 0.16) || (uplink && r1 < 0.34);
      const operUp = adminUp && !down;
      const hasError = operUp && !uplink && ((id === 7 && ifIndex === 30) || r2 < 0.02);
      const idle = operUp && !hasError && !uplink && r3 < 0.18;

      let state: SwitchPort['state'] = 'down';
      if (!adminUp) state = 'disabled';
      else if (!operUp) state = 'down';
      else if (hasError) state = 'error';
      else if (idle) state = 'idle';
      else state = 'active';

      const speedChoices = uplink ? [10000, 1000] : [1000, 1000, 100, 10];
      const speedMbps = operUp ? speedChoices[Math.floor(r2 * speedChoices.length) % speedChoices.length] : null;
      const baseRate = uplink ? 120e6 + r3 * 380e6 : state === 'active' ? 0.6e6 + r2 * 42e6 : 0;

      let poe: number | null = null;
      if (operUp && spec.role === 'دوربین‌ها') poe = Math.round((6 + r1 * 6) * 10) / 10;
      else if (operUp && !uplink && r3 < 0.55) poe = Math.round((4 + r1 * 12) * 10) / 10;

      ports.push({
        index: ifIndex,
        member,
        name,
        short,
        kind,
        adminUp,
        operUp,
        state,
        speedMbps,
        duplex: operUp ? (r1 < 0.04 ? 'half' : 'full') : null,
        vlan: uplink ? null : spec.role === 'دوربین‌ها' ? 130 : idx % 9 === 0 ? 20 : 10,
        vlanMode: uplink ? 'trunk' : 'access',
        alias: adminUp ? pick(PORT_ALIASES, r1) : '',
        macCount: operUp ? (uplink ? 40 + Math.floor(r1 * 120) : Math.floor(r2 * (idle ? 2 : 5))) : 0,
        rxBps: operUp ? Math.round(baseRate * (0.4 + r1 * 0.5)) : null,
        txBps: operUp ? Math.round(baseRate * (0.25 + r2 * 0.6)) : null,
        errors: hasError ? 12 + Math.floor(r3 * 800) : 0,
        discards: hasError ? Math.floor(r1 * 120) : 0,
        crcErrors: hasError ? 4 + Math.floor(r2 * 90) : 0,
        poeWatts: poe,
        lastChangeAt: operUp ? Date.now() - Math.floor(r3 * 14 * 24 * HOUR) : Date.now() - Math.floor(r2 * 5 * HOUR),
        flapCount: troubled ? 3 + Math.floor(r1 * 4) : r3 < 0.05 ? 1 : 0,
      });
    }
  }

  return ports;
}

function countPorts(ports: SwitchPort[]): SwitchPortCounts {
  const counts: SwitchPortCounts = {
    total: ports.length,
    up: 0,
    active: 0,
    idle: 0,
    down: 0,
    disabled: 0,
    error: 0,
  };
  for (const p of ports) {
    if (p.operUp) counts.up += 1;
    if (p.state === 'active') counts.active += 1;
    if (p.state === 'idle') counts.idle += 1;
    if (p.state === 'down') counts.down += 1;
    if (p.state === 'disabled') counts.disabled += 1;
    if (p.state === 'error') counts.error += 1;
  }
  return counts;
}

/* ------------------------------------------------------------------ */
/* MAC table و رویدادها                                                */
/* ------------------------------------------------------------------ */

function macString(seed: number): string {
  const octets = [0, 1, 2, 3, 4, 5].map((i) => Math.floor(rand(seed, i, 71) * 256));
  octets[0] = (octets[0] | 0x02) & 0xfe; // unicast و locally-administered
  return octets.map((o) => o.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

function buildMacs(id: number, ports: SwitchPort[]): SwitchMacEntry[] {
  const entries: SwitchMacEntry[] = [];
  ports
    .filter((p) => p.operUp)
    .forEach((p) => {
      for (let i = 0; i < p.macCount; i += 1) {
        const seed = id * 1000 + p.index * 10 + i;
        const uplink = p.kind === 'sfp';
        entries.push({
          mac: macString(seed),
          port: p.index,
          portName: p.short,
          vlan: uplink ? 10 + (i % 3) * 10 : (p.vlan ?? 10),
          type: rand(seed, 9, 9) < 0.06 ? 'static' : 'dynamic',
          ageSec: Math.floor(rand(seed, 17, 19) * 280),
          vendor: uplink && rand(seed, 4, 4) < 0.7 ? 'Cisco Systems' : pick(VENDORS, rand(seed, 3, 5)),
          duplicate: false,
        });
      }
    });

  // یک MAC روی دو پورت (نشانهٔ حلقه) تا حالت هشدار در طرح دیده شود
  if (id === 7 && entries.length > 20) {
    const src = entries.find((e) => !e.duplicate);
    const target = ports.find((p) => src && p.index !== src.port && p.operUp && p.kind === 'copper');
    if (src && target) {
      entries.push({ ...src, port: target.index, portName: target.short, duplicate: true });
    }
  }

  return entries.sort((a, b) => a.vlan - b.vlan || a.port - b.port || a.mac.localeCompare(b.mac));
}

function buildEvents(id: number, ports: SwitchPort[]): SwitchEvent[] {
  const events: SwitchEvent[] = [];
  ports
    .filter((p) => p.flapCount > 0)
    .slice(0, 2)
    .forEach((p, i) => {
      events.push({
        id: `${id}-flap-${p.index}`,
        at: Date.now() - (2 + i * 5) * HOUR,
        severity: 'warning',
        kind: 'link',
        port: p.short,
        message: `نوسان لینک — ${p.flapCount} بار گسست در ۱۰ دقیقه`,
      });
    });

  const errPort = ports.find((p) => p.errors > 0);
  if (errPort) {
    events.push({
      id: `${id}-err-${errPort.index}`,
      at: Date.now() - 42 * MINUTE,
      severity: 'warning',
      kind: 'error',
      port: errPort.short,
      message: `رشد خطای CRC — مجموع ${errPort.crcErrors} خطا`,
    });
  }

  if (id === 7) {
    events.push({
      id: `${id}-poe`,
      at: Date.now() - 6 * HOUR,
      severity: 'warning',
      kind: 'poe',
      port: null,
      message: 'مصرف PoE به ۸۶٪ بودجه رسید',
    });
  }

  events.push({
    id: `${id}-poll`,
    at: Date.now() - Math.floor(rand(id, 1, 2) * 90 + 10) * 1000,
    severity: 'info',
    kind: 'snmp',
    port: null,
    message: 'پول موفق با SNMPv3 (authPriv)',
  });

  return events.sort((a, b) => b.at - a.at);
}

/* ------------------------------------------------------------------ */
/* سیستم و سلامت                                                       */
/* ------------------------------------------------------------------ */

function healthOf(counts: SwitchPortCounts, stale: boolean): SwitchHealth {
  if (stale) return 'critical';
  if (counts.error > 0) return 'warning';
  return 'ok';
}

function buildSystem(spec: SwitchSpec, id: number): SwitchSystem {
  const uptime = Math.floor((6 + rand(id, 2, 3) * 44) * 24 * 3600);
  const isCisco = spec.family === 'catalyst9200';
  return {
    sysName: spec.name,
    sysDescr: isCisco
      ? 'Cisco IOS Software, C9200 Software (C9200-UNIVERSALK9-M), Version 17.09.04a'
      : 'Cisco CBS350 Series Managed Switch, Firmware 3.2.0.94',
    sysObjectId: isCisco ? '1.3.6.1.4.1.9.1.2494' : '1.3.6.1.4.1.9.1.2675',
    serial: isCisco ? `FOC2${id}4L8QR` : `FOC2${id}9K2XW`,
    firmware: isCisco ? '17.09.04a' : '3.2.0.94',
    hardware: isCisco ? 'V02' : 'V01',
    uptimeSec: uptime,
    bootAt: Date.now() - uptime * 1000,
    mgmtVlan: spec.mgmtVlan,
    mgmtIp: spec.ip,
    snmpUser: 'netwatch-ro',
    snmpAuth: 'SHA-256',
    snmpPriv: 'AES-256',
    snmpProfile: 'authPriv',
    pollIntervalSec: 60,
    timeoutMs: 1500,
    retries: 1,
    stackMembers: spec.members,
    poeBudgetW: spec.role === 'دوربین‌ها' ? 195 : 370,
    poeUsedW: Math.round((40 + rand(id, 5, 5) * 160) * 10) / 10,
    tempC: Math.round((33 + rand(id, 6, 6) * 16) * 10) / 10,
    psuStatus: id === 7 ? 'degraded' : 'ok',
    fanStatus: 'ok',
  };
}

/* ------------------------------------------------------------------ */
/* رکوردهای پایه (کش‌شده)                                              */
/* ------------------------------------------------------------------ */

function buildBase(id: number): SwitchDetail {
  const spec = SPECS[id - 1];
  const ports = buildPorts(spec, id);
  const counts = countPorts(ports);
  const macs = buildMacs(id, ports);
  const events = buildEvents(id, ports);
  // سوییچ هفتم عمداً «کهنه» است تا حالت خطا در فهرست دیده شود
  const stale = id === 7;
  const upPorts = ports.filter((p) => p.operUp);
  const system = buildSystem(spec, id);

  return {
    id,
    name: spec.name,
    ip: spec.ip,
    family: spec.family,
    model: spec.model,
    location: spec.location,
    role: spec.role,
    enabled: id !== 20,
    health: healthOf(counts, stale),
    stale,
    lastPollAt: stale ? Date.now() - 9 * MINUTE : Date.now() - Math.floor(rand(id, 8, 8) * 40) * 1000,
    lastPollOk: !stale,
    lastPollError: stale ? 'timeout: no SNMP response after 3 attempts' : '',
    counts,
    rxBps: upPorts.reduce((s, p) => s + (p.rxBps ?? 0), 0),
    txBps: upPorts.reduce((s, p) => s + (p.txBps ?? 0), 0),
    macCount: macs.length,
    openAlerts: counts.error > 0 ? 1 : 0,
    firmware: system.firmware,
    uptimeSec: system.uptimeSec,
    mgmtVlan: spec.mgmtVlan,
    source: 'demo',
    system,
    ports,
    macs,
    events,
  };
}

const baseCache = new Map<number, SwitchDetail>();

function base(id: number): SwitchDetail {
  let rec = baseCache.get(id);
  if (!rec) {
    rec = buildBase(id);
    baseCache.set(id, rec);
  }
  return rec;
}

/* ------------------------------------------------------------------ */
/* API نمایشی                                                          */
/* ------------------------------------------------------------------ */

function toSummary(d: SwitchDetail): SwitchSummary {
  const { system: _system, ports: _ports, macs: _macs, events: _events, ...summary } = d;
  return summary;
}

export function demoSwitchSummaries(): SwitchSummary[] {
  return SPECS.map((_, i) => toSummary(base(i + 1)));
}

export function demoSwitchDetail(id: number): SwitchDetail | null {
  if (!Number.isInteger(id) || id < 1 || id > SPECS.length) return null;
  return base(id);
}

/** نمونه‌های ترافیک یک پورت؛ برای پورت down مقدار null برمی‌گرداند */
export function demoPortTraffic(switchId: number, portIndex: number, minutes = 60): SwitchPortTraffic {
  const detail = base(switchId);
  const port = detail.ports.find((p) => p.index === portIndex);
  const now = Math.floor(Date.now() / MINUTE) * MINUTE;
  const count = Math.max(2, Math.round(minutes));
  const from = now - (count - 1) * MINUTE;

  const points: SwitchPortTraffic['points'] = [];
  if (!port || !port.operUp) {
    for (let i = 0; i < count; i += 1) points.push({ t: from + i * MINUTE, rx: null, tx: null });
    return { port: portIndex, from, to: now, bucketMs: MINUTE, points };
  }

  const rxBase = port.rxBps ?? 1e6;
  const txBase = port.txBps ?? 1e6;
  const uplink = port.kind === 'sfp';

  for (let i = 0; i < count; i += 1) {
    const t = from + i * MINUTE;
    const dayPhase = Math.sin((((t / MINUTE) % 1440) / 1440) * Math.PI * 2 - Math.PI / 2);
    const slow = 1 + 0.34 * dayPhase;
    const fast = 1 + 0.22 * Math.sin((((t / MINUTE) % 37) / 37) * Math.PI * 2);
    const noiseR = 0.84 + rand(switchId, portIndex * 3 + 1, t / MINUTE) * 0.42;
    const noiseT = 0.84 + rand(switchId, portIndex * 3 + 2, t / MINUTE) * 0.42;
    const burst = rand(switchId, portIndex * 3 + 3, t / MINUTE) > 0.965 ? 2.6 : 1;
    points.push({
      t,
      rx: Math.max(0, Math.round(rxBase * slow * fast * noiseR * burst * (uplink ? 1 : 0.9))),
      tx: Math.max(0, Math.round(txBase * slow * fast * noiseT)),
    });
  }

  return { port: portIndex, from, to: now, bucketMs: MINUTE, points };
}

/** ترافیک مجموع سوییچ در همان پنجره (جمع پورت‌های up) */
export function demoSwitchTraffic(switchId: number, minutes = 60): SwitchPortTraffic {
  const detail = base(switchId);
  const totals = new Map<number, { rx: number; tx: number }>();
  for (const port of detail.ports) {
    if (!port.operUp) continue;
    for (const p of demoPortTraffic(switchId, port.index, minutes).points) {
      const cur = totals.get(p.t) ?? { rx: 0, tx: 0 };
      cur.rx += p.rx ?? 0;
      cur.tx += p.tx ?? 0;
      totals.set(p.t, cur);
    }
  }
  const now = Math.floor(Date.now() / MINUTE) * MINUTE;
  const count = Math.max(2, Math.round(minutes));
  return {
    port: 0,
    from: now - (count - 1) * MINUTE,
    to: now,
    bucketMs: MINUTE,
    points: [...totals.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, rx: v.rx, tx: v.tx })),
  };
}

export const DEMO_SWITCH_COUNT = SPECS.length;

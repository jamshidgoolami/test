/**
 * NetWatch — لایهٔ دادهٔ ماژول سوییچ
 * ----------------------------------------------------------------
 * همهٔ کوئری‌ها اینجا هستند تا مسیرها و poller به SQL دست نزنند. خروجی‌ها دقیقاً
 * شکل قرارداد `web/src/lib/types.ts` را دارند (SwitchSummary/SwitchDetail/…)
 * تا رابط کاربری بدون تبدیل اضافه مصرف کند.
 *
 * امنیت: کلیدهای SNMPv3 فقط با AES-256-GCM و AAD مخصوص هر سوییچ ذخیره
 * می‌شوند؛ پاسخ‌های عمومی هرگز راز برنمی‌گردانند.
 */
import { db, transaction } from '../db.js';
import { decryptSecret, encryptSecret, tryDecryptSecret } from '../credential-crypto.js';
import { computePortRate, portState } from './counters.js';
import { familyOf, normalizePortName, portKindOf, shortPortName, stackMemberOf } from './normalize.js';

const FAMILIES = new Set(['cbs350', 'catalyst9200', 'generic']);
const AUTH_PROTOS = new Set(['md5', 'sha', 'sha224', 'sha256', 'sha384', 'sha512']);
const PRIV_PROTOS = new Set(['des', 'aes', 'aes256', 'aes256r']);
const MIN_INTERVAL = 30;
const MAX_INTERVAL = 300;

const authAad = (id) => `switch:${id}:auth`;
const privAad = (id) => `switch:${id}:priv`;

const HOUR = 3_600_000;

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function boolInt(value, fallback = 1) {
  if (value === undefined || value === null || value === '') return fallback;
  return value ? 1 : 0;
}

function hostLooksValid(host) {
  const value = String(host || '').trim();
  if (!value || value.length > 253) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    return value.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255);
  }
  if (value.includes(':')) return /^[0-9a-f:]+$/i.test(value) && value.length <= 45;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(value);
}

/* ------------------------------------------------------------------ */
/* ردیف‌ها و رازها                                                     */
/* ------------------------------------------------------------------ */

export function getSwitchRow(id) {
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) return null;
  return db.prepare('SELECT * FROM switches WHERE id = ?').get(numeric) ?? null;
}

export function getSwitchRowByHost(host) {
  return db.prepare('SELECT * FROM switches WHERE host = ?').get(String(host || '').trim()) ?? null;
}

export function listSwitchRows() {
  return db.prepare('SELECT * FROM switches ORDER BY name COLLATE NOCASE ASC, id ASC').all();
}

export function switchSecrets(row) {
  if (!row) return null;
  return {
    user: row.snmp_user,
    authProto: row.snmp_auth_proto,
    privProto: row.snmp_priv_proto,
    authKey: tryDecryptSecret(row.auth_enc, authAad(row.id)),
    privKey: tryDecryptSecret(row.priv_enc, privAad(row.id)),
    context: row.snmp_context || '',
  };
}

/** آیا رازها قابل رمزگشایی‌اند؟ (برای تشخیص کلید عوض‌شده) */
export function secretsUsable(row) {
  if (!row?.auth_enc || !row?.priv_enc) return false;
  try {
    decryptSecret(row.auth_enc, authAad(row.id));
    decryptSecret(row.priv_enc, privAad(row.id));
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* خروجی عمومی                                                        */
/* ------------------------------------------------------------------ */

function countsOf(ports) {
  const counts = { total: 0, up: 0, active: 0, idle: 0, down: 0, disabled: 0, error: 0 };
  for (const p of ports) {
    counts.total += 1;
    if (p.operUp) counts.up += 1;
    if (p.state === 'active') counts.active += 1;
    else if (p.state === 'idle') counts.idle += 1;
    else if (p.state === 'error') counts.error += 1;
    else if (p.state === 'down') counts.down += 1;
    else if (p.state === 'disabled') counts.disabled += 1;
  }
  return counts;
}

function portIsStale(row, now = Date.now()) {
  if (!row.enabled) return false;
  // یک Poll ناموفق دادهٔ فعلی را غیرقابل‌اعتماد می‌کند؛ مقادیر قبلی می‌مانند ولی
  // UI با نشان «کهنه» و بنر خطا نمایش می‌دهد.
  if (row.last_poll_ok === 0) return true;
  const last = Number(row.last_poll_at) || 0;
  if (!last) return true;
  return now - last > Math.max(3 * Number(row.poll_interval_sec || 60) * 1000, 180_000);
}

function healthOf(row, counts, stale) {
  if (!row.last_poll_at) return 'unknown';
  if (stale) return 'critical';
  if (counts.error > 0) return 'warning';
  return 'ok';
}

/** ردیف switch_ports → SwitchPort قرارداد UI. */
export function publicPort(row) {
  const adminUp = Boolean(row.admin_up);
  const operUp = Boolean(row.oper_up);
  const state = portState({
    adminUp,
    operUp,
    errors: row.errors,
    rxBps: row.rx_bps,
    txBps: row.tx_bps,
    macCount: row.mac_count,
  });
  return {
    index: Number(row.if_index),
    member: Number(row.stack_member) || 1,
    name: row.if_name,
    short: shortPortName(row.if_name),
    kind: row.kind === 'sfp' ? 'sfp' : 'copper',
    adminUp,
    operUp,
    state,
    speedMbps: row.speed_mbps ?? null,
    duplex: row.duplex === 'half' ? 'half' : row.duplex ? 'full' : null,
    vlan: row.vlan ?? null,
    vlanMode: row.vlan_mode === 'trunk' ? 'trunk' : 'access',
    alias: row.if_alias || '',
    macCount: Number(row.mac_count) || 0,
    rxBps: row.rx_bps ?? null,
    txBps: row.tx_bps ?? null,
    errors: Number(row.errors) || 0,
    discards: Number(row.discards) || 0,
    crcErrors: Number(row.crc_errors) || 0,
    poeWatts: row.poe_watts ?? null,
    lastChangeAt: row.last_change_at ?? null,
    flapCount: Number(row.flap_count) || 0,
  };
}

export function portsFor(switchId) {
  const rows = db
    .prepare('SELECT * FROM switch_ports WHERE switch_id = ? ORDER BY stack_member ASC, if_index ASC')
    .all(switchId);
  return rows.map(publicPort);
}

/** شمارش‌ها از روی جدول پورت‌ها (منبع حقیقت، نه ستون کش‌شده). */
export function countsFor(switchId) {
  return countsOf(portsFor(switchId));
}

export function macCountFor(switchId) {
  const row = db.prepare('SELECT COUNT(*) AS c FROM switch_macs WHERE switch_id = ?').get(switchId);
  return Number(row?.c) || 0;
}

export function totalRxTx(switchId) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(rx_bps),0) AS rx, COALESCE(SUM(tx_bps),0) AS tx
         FROM switch_ports WHERE switch_id = ? AND oper_up = 1`
    )
    .get(switchId);
  return { rxBps: Number(row?.rx) || 0, txBps: Number(row?.tx) || 0 };
}

function openAlertsCount(switchId) {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM alerts WHERE switch_id = ? AND status = 'active'")
    .get(switchId);
  return Number(row?.c) || 0;
}

export function publicSummary(row, ports = null) {
  const list = ports ?? portsFor(row.id);
  const counts = countsOf(list);
  const stale = portIsStale(row);
  const traffic = { rxBps: 0, txBps: 0 };
  for (const p of list) {
    if (!p.operUp) continue;
    traffic.rxBps += p.rxBps ?? 0;
    traffic.txBps += p.txBps ?? 0;
  }
  const macCount = macCountFor(row.id);
  return {
    id: row.id,
    name: row.name,
    ip: row.host,
    family: FAMILIES.has(row.family) ? row.family : 'generic',
    model: row.model || '',
    location: row.location || '',
    role: row.role || '',
    enabled: Boolean(row.enabled),
    health: healthOf(row, counts, stale),
    stale,
    lastPollAt: row.last_poll_at ?? null,
    lastPollOk: row.last_poll_ok === null || row.last_poll_ok === undefined ? null : Boolean(row.last_poll_ok),
    lastPollError: row.last_poll_error || '',
    counts,
    rxBps: traffic.rxBps,
    txBps: traffic.txBps,
    macCount,
    openAlerts: openAlertsCount(row.id),
    firmware: row.firmware || '',
    uptimeSec: row.sys_uptime_sec ?? null,
    mgmtVlan: row.mgmt_vlan ?? null,
    source: 'snmp',
  };
}

/** سیستم/سخت‌افزار برای SwitchDetail. */
export function publicSystem(row, ports) {
  const members = new Set(ports.map((p) => Number(p.member) || 1));
  return {
    sysName: row.sys_name || row.name,
    sysDescr: row.sys_descr || '',
    sysObjectId: row.sys_object_id || '',
    serial: row.serial || '',
    firmware: row.firmware || '',
    hardware: row.hardware || '',
    uptimeSec: row.sys_uptime_sec ?? null,
    bootAt: row.boot_at ?? null,
    mgmtVlan: row.mgmt_vlan ?? 0,
    mgmtIp: row.host,
    snmpUser: row.snmp_user || '',
    snmpAuth: String(row.snmp_auth_proto || '').toUpperCase(),
    snmpPriv: String(row.snmp_priv_proto || '').toUpperCase(),
    snmpProfile: 'authPriv',
    pollIntervalSec: Number(row.poll_interval_sec) || 60,
    timeoutMs: Number(row.timeout_ms) || 1500,
    retries: Number(row.retries) || 0,
    stackMembers: Math.max(1, members.size || Number(row.stack_members) || 1),
    poeBudgetW: row.poe_budget_w ?? null,
    poeUsedW: row.poe_used_w ?? null,
    tempC: row.temp_c ?? null,
    psuStatus: row.psu_status || 'unknown',
    fanStatus: row.fan_status || 'unknown',
  };
}

export function macsFor(switchId, limit = 2000) {
  const rows = db
    .prepare(
      `SELECT m.*, p.if_name
         FROM switch_macs m
         LEFT JOIN switch_ports p ON p.switch_id = m.switch_id AND p.if_index = m.if_index
        WHERE m.switch_id = ?
        ORDER BY m.vlan ASC, m.if_index ASC, m.mac ASC
        LIMIT ?`
    )
    .all(switchId, limit);

  const perMac = db
    .prepare(
      `SELECT mac, COUNT(DISTINCT if_index) AS ports
         FROM switch_macs WHERE switch_id = ? GROUP BY mac HAVING ports > 1`
    )
    .all(switchId);
  const duplicates = new Set(perMac.map((r) => r.mac));

  return rows.map((r) => ({
    mac: r.mac,
    port: Number(r.if_index),
    portName: r.if_name || r.port_name || `if${r.if_index}`,
    vlan: Number(r.vlan) || 0,
    type: r.entry_type === 'static' ? 'static' : 'dynamic',
    ageSec: Number(r.age_sec) || 0,
    vendor: r.vendor || '—',
    duplicate: duplicates.has(r.mac),
  }));
}

export function eventsFor(switchId, limit = 100) {
  return db
    .prepare('SELECT * FROM switch_events WHERE switch_id = ? ORDER BY at DESC, id DESC LIMIT ?')
    .all(switchId, limit)
    .map((r) => ({
      id: String(r.id),
      at: Number(r.at),
      severity: ['info', 'warning', 'critical'].includes(r.severity) ? r.severity : 'info',
      kind: r.kind,
      port: r.port || null,
      message: r.message || '',
    }));
}

export function pollsFor(switchId, limit = 50) {
  return db
    .prepare('SELECT * FROM switch_polls WHERE switch_id = ? ORDER BY started_at DESC LIMIT ?')
    .all(switchId, limit)
    .map((r) => ({
      id: r.id,
      startedAt: Number(r.started_at),
      finishedAt: r.finished_at ?? null,
      ok: Boolean(r.ok),
      errorCode: r.error_code || '',
      error: r.error || '',
      durationMs: r.duration_ms ?? null,
      portsSeen: Number(r.ports_seen) || 0,
      macsSeen: Number(r.macs_seen) || 0,
    }));
}

export function neighborsFor(switchId) {
  return db
    .prepare('SELECT * FROM switch_neighbors WHERE switch_id = ? ORDER BY local_if ASC')
    .all(switchId)
    .map((r) => ({
      localPort: r.local_if,
      remoteName: r.remote_name,
      remotePort: r.remote_port,
      platform: r.remote_platform,
      protocol: r.protocol,
      seenAt: Number(r.seen_at) || null,
    }));
}

export function getSwitchDetail(id) {
  const row = getSwitchRow(id);
  if (!row) return null;
  const ports = portsFor(row.id);
  const summary = publicSummary(row, ports);
  return {
    ...summary,
    system: publicSystem(row, ports),
    ports,
    macs: macsFor(row.id),
    events: eventsFor(row.id),
  };
}

/* ------------------------------------------------------------------ */
/* CRUD                                                               */
/* ------------------------------------------------------------------ */

function validateInput(input, { partial = false, current = null } = {}) {
  const errors = [];
  const out = {};

  if (!partial || input.name !== undefined) {
    const name = String(input.name ?? current?.name ?? '').trim();
    if (!name) errors.push('نام سوییچ الزامی است.');
    if (name.length > 100) errors.push('نام سوییچ حداکثر ۱۰۰ نویسه است.');
    out.name = name;
  }

  if (!partial || input.host !== undefined || input.ip !== undefined) {
    const host = String(input.host ?? input.ip ?? current?.host ?? '').trim();
    if (!hostLooksValid(host)) errors.push('آدرس IP یا نام میزبان مدیریتی معتبر نیست.');
    out.host = host;
  }

  if (!partial || input.family !== undefined) {
    const family = String(input.family ?? current?.family ?? 'generic');
    if (!FAMILIES.has(family)) errors.push('خانوادهٔ سوییچ نامعتبر است.');
    out.family = family;
  }

  for (const key of ['model', 'location', 'role', 'snmp_context', 'serial', 'hardware']) {
    const camel = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    if (input[key] !== undefined || input[camel] !== undefined) {
      out[key] = String(input[key] ?? input[camel] ?? '').slice(0, 200);
    }
  }

  if (input.mgmtVlan !== undefined || input.mgmt_vlan !== undefined) {
    const vlan = input.mgmtVlan ?? input.mgmt_vlan;
    out.mgmt_vlan = vlan === null || vlan === '' ? null : clampInt(vlan, 1, 4094, null);
  }

  if (input.enabled !== undefined) out.enabled = boolInt(input.enabled, 1);
  if (input.pollIntervalSec !== undefined || input.poll_interval_sec !== undefined) {
    out.poll_interval_sec = clampInt(input.pollIntervalSec ?? input.poll_interval_sec, MIN_INTERVAL, MAX_INTERVAL, 60);
  }
  if (input.timeoutMs !== undefined || input.timeout_ms !== undefined) {
    out.timeout_ms = clampInt(input.timeoutMs ?? input.timeout_ms, 500, 30000, 1500);
  }
  if (input.retries !== undefined) out.retries = clampInt(input.retries, 0, 5, 1);

  if (!partial || input.snmpUser !== undefined || input.snmp_user !== undefined) {
    const user = String(input.snmpUser ?? input.snmp_user ?? current?.snmp_user ?? '').trim();
    if (!user) errors.push('کاربر SNMPv3 الزامی است.');
    out.snmp_user = user;
  }

  if (!partial || input.authProto !== undefined || input.snmp_auth_proto !== undefined) {
    const proto = String(input.authProto ?? input.snmp_auth_proto ?? current?.snmp_auth_proto ?? 'sha256').toLowerCase();
    if (!AUTH_PROTOS.has(proto)) errors.push('پروتکل احراز SNMP پشتیبانی نمی‌شود.');
    out.snmp_auth_proto = proto;
  }

  if (!partial || input.privProto !== undefined || input.snmp_priv_proto !== undefined) {
    const proto = String(input.privProto ?? input.snmp_priv_proto ?? current?.snmp_priv_proto ?? 'aes256').toLowerCase();
    if (!PRIV_PROTOS.has(proto)) errors.push('پروتکل رمزنگاری SNMP پشتیبانی نمی‌شود.');
    out.snmp_priv_proto = proto;
  }

  const authKey = input.authKey ?? input.authKeyPlain;
  const privKey = input.privKey ?? input.privKeyPlain;
  if (!partial) {
    if (!authKey || String(authKey).length < 8) errors.push('کلید احراز SNMPv3 حداقل ۸ نویسه است.');
    if (!privKey || String(privKey).length < 8) errors.push('کلید رمزنگاری SNMPv3 حداقل ۸ نویسه است.');
  } else {
    if (authKey !== undefined && authKey !== '' && String(authKey).length < 8) {
      errors.push('کلید احراز SNMPv3 حداقل ۸ نویسه است.');
    }
    if (privKey !== undefined && privKey !== '' && String(privKey).length < 8) {
      errors.push('کلید رمزنگاری SNMPv3 حداقل ۸ نویسه است.');
    }
  }

  if (errors.length) {
    const error = new Error(errors.join(' '));
    error.status = 400;
    error.errors = errors;
    throw error;
  }
  return { values: out, authKey, privKey };
}

function linkDeviceId(host) {
  try {
    const row = db.prepare('SELECT id FROM devices WHERE ip = ? ORDER BY id ASC LIMIT 1').get(host);
    return row?.id ?? null;
  } catch {
    return null;
  }
}

export function createSwitch(input = {}) {
  const { values, authKey, privKey } = validateInput(input);
  const existing = getSwitchRowByHost(values.host);
  if (existing) {
    const error = new Error('سوییچی با این آدرس از قبل ثبت شده است.');
    error.status = 409;
    throw error;
  }
  const now = Date.now();
  const info = db
    .prepare(
      `INSERT INTO switches
        (name, host, family, model, location, role, mgmt_vlan, enabled, poll_interval_sec, timeout_ms, retries,
         snmp_user, snmp_auth_proto, snmp_priv_proto, snmp_context, auth_enc, priv_enc, device_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'','',?,?,?)`
    )
    .run(
      values.name,
      values.host,
      values.family ?? 'generic',
      values.model ?? '',
      values.location ?? '',
      values.role ?? '',
      values.mgmt_vlan ?? null,
      values.enabled ?? 1,
      values.poll_interval_sec ?? 60,
      values.timeout_ms ?? 1500,
      values.retries ?? 1,
      values.snmp_user,
      values.snmp_auth_proto ?? 'sha256',
      values.snmp_priv_proto ?? 'aes256',
      values.snmp_context ?? '',
      linkDeviceId(values.host),
      now,
      now
    );
  const id = Number(info.lastInsertRowid);
  // رمزها بعد از دریافت id رمز می‌شوند تا AAD هر سوییچ یکتا باشد.
  db.prepare('UPDATE switches SET auth_enc = ?, priv_enc = ? WHERE id = ?').run(
    encryptSecret(String(authKey), authAad(id)),
    encryptSecret(String(privKey), privAad(id)),
    id
  );
  return publicSummary(getSwitchRow(id));
}

export function updateSwitch(id, input = {}) {
  const current = getSwitchRow(id);
  if (!current) return null;
  const { values, authKey, privKey } = validateInput(input, { partial: true, current });
  if (values.host && values.host !== current.host) {
    const clash = getSwitchRowByHost(values.host);
    if (clash && clash.id !== current.id) {
      const error = new Error('سوییچی با این آدرس از قبل ثبت شده است.');
      error.status = 409;
      throw error;
    }
    values.device_id = linkDeviceId(values.host);
  }
  const keys = Object.keys(values);
  const params = keys.map((key) => values[key]);
  if (authKey) {
    params.push(encryptSecret(String(authKey), authAad(current.id)));
    keys.push('auth_enc');
  }
  if (privKey) {
    params.push(encryptSecret(String(privKey), privAad(current.id)));
    keys.push('priv_enc');
  }
  // نام ستون‌ها از کلیدهای ثابت همین تابع می‌آید (هرگز از ورودی کاربر)؛ مقادیر همیشه bind می‌شوند.
  db.prepare(`UPDATE switches SET ${keys.map((key) => `${key} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(
    ...params,
    Date.now(),
    current.id
  );
  return publicSummary(getSwitchRow(current.id));
}

export function deleteSwitch(id) {
  const current = getSwitchRow(id);
  if (!current) return false;
  db.prepare('DELETE FROM switches WHERE id = ?').run(current.id);
  return true;
}

/** تغییر دستی پرچم پایش پورت (برای هشدار port_down). */
export function setPortWatch(switchId, ifIndex, watch) {
  const info = db
    .prepare('UPDATE switch_ports SET watch = ? WHERE switch_id = ? AND if_index = ?')
    .run(watch ? 1 : 0, switchId, ifIndex);
  return info.changes > 0;
}

/* ------------------------------------------------------------------ */
/* درج نتیجهٔ Poll                                                    */
/* ------------------------------------------------------------------ */

/**
 * همهٔ دادهٔ یک Poll را در یک تراکنش ذخیره می‌کند.
 * @param {object} row ردیف switch (قبل از به‌روزرسانی)
 * @param {object} snapshot { at, ports, macs, neighbors, system, durationMs, startedAt, ok, errorCode, error }
 */
export function saveCollection(row, snapshot) {
  const at = Number(snapshot.at) || Date.now();
  const now = at;
  const previous = new Map(
    db.prepare('SELECT * FROM switch_ports WHERE switch_id = ?').all(row.id).map((p) => [Number(p.if_index), p])
  );
  const events = [];
  const storedPorts = [];
  const watchDown = [];
  // برای هشدار «همسایهٔ گم‌شده» باید بدانیم پیش از این snapshot چه همسایه‌هایی
  // شناخته‌شده بودند؛ جدول بعد از این بلوک جایگزین می‌شود.
  const previousNeighbors = db
    .prepare('SELECT local_if, remote_name, remote_port FROM switch_neighbors WHERE switch_id = ?')
    .all(row.id);
  const system = snapshot.system || {};

  const upsert = db.prepare(`
    INSERT INTO switch_ports
      (switch_id, if_index, stack_member, if_name, if_name_raw, if_alias, if_type, kind,
       admin_up, oper_up, speed_mbps, duplex, vlan, vlan_mode, bridge_port, capacity_bps,
       mac_count, last_rx_octets, last_tx_octets, last_counter_at, rx_bps, tx_bps,
       errors, discards, crc_errors, poe_watts, flap_count, watch, last_change_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(switch_id, if_index) DO UPDATE SET
      stack_member=excluded.stack_member, if_name=excluded.if_name, if_name_raw=excluded.if_name_raw,
      if_alias=excluded.if_alias, if_type=excluded.if_type, kind=excluded.kind,
      admin_up=excluded.admin_up, oper_up=excluded.oper_up, speed_mbps=excluded.speed_mbps,
      duplex=excluded.duplex, vlan=excluded.vlan, vlan_mode=excluded.vlan_mode,
      bridge_port=excluded.bridge_port, capacity_bps=excluded.capacity_bps, mac_count=excluded.mac_count,
      last_rx_octets=excluded.last_rx_octets, last_tx_octets=excluded.last_tx_octets,
      last_counter_at=excluded.last_counter_at, rx_bps=excluded.rx_bps, tx_bps=excluded.tx_bps,
      errors=excluded.errors, discards=excluded.discards, crc_errors=excluded.crc_errors,
      poe_watts=excluded.poe_watts, flap_count=excluded.flap_count, watch=excluded.watch,
      last_change_at=excluded.last_change_at, updated_at=excluded.updated_at
  `);

  const insertMetric = db.prepare(`
    INSERT INTO switch_port_metrics
      (switch_id, if_index, stack_member, ts, rx_bps, tx_bps, util_pct, rx_delta_bytes, tx_delta_bytes, errors, discards)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(switch_id, if_index, ts) DO UPDATE SET
      rx_bps = COALESCE(excluded.rx_bps, rx_bps),
      tx_bps = COALESCE(excluded.tx_bps, tx_bps),
      util_pct = COALESCE(excluded.util_pct, util_pct),
      rx_delta_bytes = COALESCE(switch_port_metrics.rx_delta_bytes, 0) + COALESCE(excluded.rx_delta_bytes, 0),
      tx_delta_bytes = COALESCE(switch_port_metrics.tx_delta_bytes, 0) + COALESCE(excluded.tx_delta_bytes, 0),
      errors = MAX(switch_port_metrics.errors, excluded.errors),
      discards = MAX(switch_port_metrics.discards, excluded.discards)
  `);

  transaction(() => {
    for (const port of snapshot.ports) {
      const prev = previous.get(port.ifIndex);
      const nominal = Number(row.poll_interval_sec || 60) * 1000;
      const rate = computePortRate({
        prevRx: prev?.last_rx_octets ?? null,
        prevTx: prev?.last_tx_octets ?? null,
        prevAt: prev?.last_counter_at ?? null,
        rx: port.rxOctets,
        tx: port.txOctets,
        now,
        capacityBps: port.capacityBps,
        nominalIntervalMs: nominal,
      });

      const macCount = port.macCount ?? previous.get(port.ifIndex)?.mac_count ?? 0;
      const upChanged = prev ? Boolean(prev.oper_up) !== Boolean(port.operUp) : false;
      const adminChanged = prev ? Boolean(prev.admin_up) !== Boolean(port.adminUp) : false;
      const flapCount = (Number(prev?.flap_count) || 0) + (upChanged ? 1 : 0);
      const lastChangeAt = upChanged || adminChanged ? now : (prev?.last_change_at ?? null);
      const errors = Number(port.inErrors || 0) + Number(port.outErrors || 0);
      const discards = Number(port.inDiscards || 0) + Number(port.outDiscards || 0);

      upsert.run(
        row.id,
        port.ifIndex,
        port.member ?? 1,
        port.name,
        port.rawName ?? port.name,
        port.alias ?? '',
        port.ifType ?? null,
        port.kind,
        port.adminUp ? 1 : 0,
        port.operUp ? 1 : 0,
        port.speedMbps ?? null,
        port.duplex ?? null,
        port.vlan ?? null,
        port.vlanMode ?? 'access',
        port.bridgePort ?? null,
        port.capacityBps ?? null,
        macCount,
        port.rxOctets === null || port.rxOctets === undefined ? null : String(port.rxOctets),
        port.txOctets === null || port.txOctets === undefined ? null : String(port.txOctets),
        now,
        rate.rxBps,
        rate.txBps,
        errors,
        discards,
        Number(port.crcErrors || errors || 0),
        port.poeWatts ?? null,
        flapCount,
        prev?.watch ? 1 : 0,
        lastChangeAt,
        now
      );

      if (!rate.reset && rate.rxBps !== null) {
        insertMetric.run(
          row.id,
          port.ifIndex,
          port.member ?? 1,
          Math.floor(now / 60_000) * 60_000,
          rate.rxBps,
          rate.txBps,
          rate.utilPct,
          rate.rxDelta,
          rate.txDelta,
          errors,
          discards
        );
      }

      if (prev) {
        if (prev.watch && prev.oper_up && !port.operUp) {
          watchDown.push({ name: port.name, alias: port.alias || '', ifIndex: port.ifIndex });
        }
        if (upChanged) {
          events.push({
            at: now,
            severity: port.operUp ? 'info' : 'warning',
            kind: 'link',
            port: port.name,
            message: port.operUp ? 'لینک برقرار شد.' : 'لینک قطع شد.',
          });
        }
        if (errors > Number(prev.errors || 0)) {
          events.push({
            at: now,
            severity: 'warning',
            kind: 'error',
            port: port.name,
            message: `رشد خطای شمارشی (${errors - Number(prev.errors || 0)} خطای جدید).`,
          });
        }
      }

      storedPorts.push({
        ...port,
        rxBps: rate.rxBps,
        txBps: rate.txBps,
        utilPct: rate.utilPct,
        macCount,
        flapCount,
        lastChangeAt,
        errors,
        discards,
      });
    }

    // پایگاه MAC به‌صورت snapshot جایگزین می‌شود (FDB همیشه کامل خوانده می‌شود).
    db.prepare('DELETE FROM switch_macs WHERE switch_id = ?').run(row.id);
    const insertMac = db.prepare(
      `INSERT OR REPLACE INTO switch_macs
        (switch_id, mac, vlan, if_index, port_name, entry_type, age_sec, seen_at, vendor)
       VALUES (?,?,?,?,?,?,?,?,?)`
    );
    for (const mac of snapshot.macs || []) {
      insertMac.run(row.id, mac.mac, mac.vlan ?? 0, mac.ifIndex, mac.portName || '', mac.type || 'dynamic', mac.ageSec ?? 0, now, '');
    }

    db.prepare('DELETE FROM switch_neighbors WHERE switch_id = ?').run(row.id);
    // هشدار همسایهٔ گم‌شده: کلیدهایی که قبلاً دیده شده بودند و الان نیستند.
    const neighborKeys = new Set(
      (snapshot.neighbors || []).map((n) => `${n.localPort}|${n.remoteName || ''}|${n.remotePort || ''}`)
    );
    for (const prev of previousNeighbors) {
      const key = `${prev.local_if}|${prev.remote_name}|${prev.remote_port}`;
      if (neighborKeys.has(key)) continue;
      events.push({
        at: now,
        severity: 'warning',
        kind: 'lldp',
        port: prev.local_if,
        message: `همسایهٔ LLDP ناپدید شد: ${prev.remote_name || '—'} (${prev.remote_port || '—'})`,
      });
    }
    const insertNeighbor = db.prepare(
      `INSERT OR REPLACE INTO switch_neighbors
        (switch_id, local_if, remote_name, remote_port, remote_platform, protocol, seen_at)
       VALUES (?,?,?,?,?,?,?)`
    );
    for (const n of snapshot.neighbors || []) {
      insertNeighbor.run(row.id, n.localPort, n.remoteName || '', n.remotePort || '', n.platform || '', n.protocol || 'lldp', now);
    }

    if (events.length) {
      const insertEvent = db.prepare(
        'INSERT INTO switch_events(switch_id, at, severity, kind, port, message, detail_json) VALUES (?,?,?,?,?,?,?)'
      );
      // سقف ۵۰ رویداد در هر poll تا یک طوفان flap جدول را پر نکند.
      for (const e of events.slice(0, 50)) {
        insertEvent.run(row.id, e.at, e.severity, e.kind, e.port, e.message, '{}');
      }
    }

    const members = new Set(storedPorts.map((p) => Number(p.member) || 1));
    db.prepare(
      `UPDATE switches SET
         sys_name = ?, sys_descr = ?, sys_object_id = ?, sys_uptime_sec = ?, boot_at = ?,
         firmware = ?, hardware = ?, serial = ?, temp_c = ?, psu_status = ?, fan_status = ?,
         poe_budget_w = ?, poe_used_w = ?, stack_members = ?, family = ?, model = ?,
         last_poll_at = ?, last_poll_ok = 1, last_poll_error = '', last_poll_error_code = '',
         last_poll_ms = ?, consecutive_failures = 0, updated_at = ?
       WHERE id = ?`
    ).run(
      system.sysName || row.name,
      system.sysDescr || '',
      system.sysObjectId || '',
      system.uptimeSec ?? null,
      system.bootAt ?? null,
      system.firmware || '',
      system.hardware || '',
      system.serial || '',
      system.tempC ?? null,
      system.psuStatus || 'unknown',
      system.fanStatus || 'unknown',
      system.poeBudgetW ?? null,
      system.poeUsedW ?? null,
      Math.max(1, members.size || 1),
      system.family || row.family,
      system.model || row.model || '',
      now,
      Number(snapshot.durationMs) || null,
      now,
      row.id
    );

    db.prepare(
      `INSERT INTO switch_polls
        (switch_id, started_at, finished_at, ok, error_code, error, duration_ms, ports_seen, macs_seen)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(
      row.id,
      Number(snapshot.startedAt) || now,
      now,
      1,
      '',
      '',
      Number(snapshot.durationMs) || null,
      storedPorts.length,
      (snapshot.macs || []).length
    );
  });

  return {
    ports: storedPorts,
    events,
    watchDown,
    facts: {
      poeBudgetW: system.poeBudgetW ?? null,
      poeUsedW: system.poeUsedW ?? null,
      macsSeen: (snapshot.macs || []).length,
      lostNeighbors: events.filter((e) => e.kind === 'lldp').length,
    },
  };
}

export function markPollFailure(id, error, code = 'SNMP_STATUS', durationMs = null) {
  const row = getSwitchRow(id);
  if (!row) return;
  const now = Date.now();
  const failures = Number(row.consecutive_failures || 0) + 1;
  db.prepare(
    `UPDATE switches SET last_poll_at = ?, last_poll_ok = 0, last_poll_error = ?, last_poll_error_code = ?,
       last_poll_ms = ?, consecutive_failures = ?, updated_at = ? WHERE id = ?`
  ).run(now, String(error || '').slice(0, 500), String(code || ''), durationMs, failures, now, id);
  db.prepare(
    `INSERT INTO switch_polls (switch_id, started_at, finished_at, ok, error_code, error, duration_ms)
     VALUES (?,?,?,0,?,?,?)`
  ).run(id, now - (Number(durationMs) || 0), now, String(code || ''), String(error || '').slice(0, 500), durationMs);
}

export function markPollStart(id, at = Date.now()) {
  db.prepare('UPDATE switches SET last_poll_at = ? WHERE id = ?').run(at, id);
}

/* ------------------------------------------------------------------ */
/* سری زمانی                                                          */
/* ------------------------------------------------------------------ */

const RANGES = {
  '1h': { ms: HOUR, bucketMs: 60_000, source: 'raw' },
  '6h': { ms: 6 * HOUR, bucketMs: 5 * 60_000, source: 'raw' },
  '24h': { ms: 24 * HOUR, bucketMs: 15 * 60_000, source: 'raw' },
  '7d': { ms: 7 * 24 * HOUR, bucketMs: HOUR, source: 'hourly' },
  '30d': { ms: 30 * 24 * HOUR, bucketMs: 4 * HOUR, source: 'hourly' },
};

export function rangeSpec(range) {
  return RANGES[String(range || '1h')] || RANGES['1h'];
}

/**
 * سری زمانی گروهی همهٔ پورت‌ها با آرایه‌های موازی.
 * @returns {{bucketMs:number, from:number, to:number, series:Record<string,{t:number[],rx:number[],tx:number[]}>}}
 */
export function seriesFor(switchId, range = '1h', ifIndexes = null) {
  const spec = rangeSpec(range);
  const to = Math.floor(Date.now() / spec.bucketMs) * spec.bucketMs;
  const from = to - spec.ms + spec.bucketMs;
  const ids = Array.isArray(ifIndexes) && ifIndexes.length ? ifIndexes.map(Number).filter(Number.isFinite) : null;
  // فقط placeholderها به SQL اضافه می‌شوند؛ ایندکس‌ها همیشه bind می‌شوند.
  const filter = ids ? `AND if_index IN (${ids.map(() => '?').join(',')})` : '';
  const rawSql = `SELECT if_index, ts, rx_bps, tx_bps FROM switch_port_metrics
              WHERE switch_id = ? AND ts >= ?`;
  const hourlySql = `SELECT if_index, hour_ts AS ts, rx_avg_bps AS rx_bps, tx_avg_bps AS tx_bps FROM switch_port_hourly
              WHERE switch_id = ? AND hour_ts >= ?`;

  const rows =
    spec.source === 'raw'
      ? db.prepare(`${rawSql} ${filter} ORDER BY ts ASC`).all(switchId, from, ...(ids || []))
      : db.prepare(`${hourlySql} ${filter} ORDER BY hour_ts ASC`).all(switchId, from, ...(ids || []));

  const buckets = new Map();
  for (const row of rows) {
    const bucket = Math.floor(Number(row.ts) / spec.bucketMs) * spec.bucketMs;
    let entry = buckets.get(bucket);
    if (!entry) {
      entry = { rx: new Map(), tx: new Map() };
      buckets.set(bucket, entry);
    }
    for (const [key, value] of [
      ['rx', row.rx_bps],
      ['tx', row.tx_bps],
    ]) {
      const port = String(row.if_index);
      const current = entry[key].get(port) ?? { sum: 0, n: 0 };
      if (value !== null && value !== undefined) {
        current.sum += Number(value);
        current.n += 1;
      }
      entry[key].set(port, current);
    }
  }

  const series = {};
  for (const [bucket, entry] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    for (const key of ['rx', 'tx']) {
      for (const [port, agg] of entry[key]) {
        const target = (series[port] ??= { t: [], rx: [], tx: [] });
        const idx = target.t.indexOf(bucket);
        const value = agg.n ? Math.round(agg.sum / agg.n) : null;
        if (idx === -1) {
          target.t.push(bucket);
          target.rx.push(key === 'rx' ? value : null);
          target.tx.push(key === 'tx' ? value : null);
        } else if (key === 'rx') target.rx[idx] = value;
        else target.tx[idx] = value;
      }
    }
  }
  const ports = Object.keys(series);
  for (const port of ports) {
    const entry = series[port];
    const order = entry.t.map((t, i) => i).sort((a, b) => entry.t[a] - entry.t[b]);
    entry.t = order.map((i) => entry.t[i]);
    entry.rx = order.map((i) => entry.rx[i]);
    entry.tx = order.map((i) => entry.tx[i]);
  }
  return { bucketMs: spec.bucketMs, from, to, series };
}

/** نمودار کوچک فهرست: مجموع همهٔ پورت‌ها در ۳۰ نمونهٔ آخر. */
export function sparklinesFor(switchIds, points = 30) {
  const out = {};
  const ids = switchIds.map(Number).filter(Number.isFinite);
  if (!ids.length) return out;
  const since = Date.now() - points * 60_000;
  const rows = db
    .prepare(
      `SELECT switch_id, ts, COALESCE(SUM(rx_bps),0) AS rx, COALESCE(SUM(tx_bps),0) AS tx
         FROM switch_port_metrics
        WHERE switch_id IN (${ids.map(() => '?').join(',')}) AND ts >= ?
        GROUP BY switch_id, ts ORDER BY ts ASC`
    )
    .all(...ids, since);
  for (const row of rows) {
    const entry = (out[row.switch_id] ??= { rx: [], tx: [] });
    entry.rx.push(Math.round(Number(row.rx) || 0));
    entry.tx.push(Math.round(Number(row.tx) || 0));
  }
  for (const key of Object.keys(out)) {
    out[key].rx = out[key].rx.slice(-points);
    out[key].tx = out[key].tx.slice(-points);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* نگهداشت                                                            */
/* ------------------------------------------------------------------ */

/**
 * رول‌آپ + حذف، **سطل به سطل و اتمیک**.
 *
 * هر سطل ساعتی در یک تراکنش تجمیع، upsert و سپس حذف می‌شود. چرا اتمیک:
 * اگر تجمیع و حذف دو تراکنش جدا بودند و بینشان فرایند می‌مرد، اجرای بعدی
 * همان ردیف‌های خام را دوباره تجمیع می‌کرد و `samples` دو برابر می‌شد
 * (میانگین وزنی درست می‌ماند ولی وزن غلط گزارش می‌شود). اتمیک‌بودن یعنی
 * «یا هر دو، یا هیچ‌کدام».
 *
 * سطل مرزی هم مهم است: فقط سطل‌هایی تجمیع می‌شوند که **کاملاً** پیش از مرز
 * تمام شده‌اند. سطل نیمه‌کاره دست‌نخورده می‌ماند تا در اجرای بعدی با همهٔ
 * دقیقه‌هایش تجمیع شود؛ وگرنه میانگینش برای همیشه از بخشی از داده ساخته
 * می‌شد و بقیهٔ دقیقه‌ها پس از حذف خام غایب می‌ماندند.
 *
 * ادغام با `ON CONFLICT` میانگین **وزنی** می‌سازد، نه بازنویسی، تا حتی اگر
 * یک سطل به هر دلیلی دوباره تجمیع شود میانگین خراب نشود.
 *
 * @param {number} beforeTs مرز؛ معمولاً ابتدای یک سطل ساعتی
 * @returns {{rolled:number, deleted:number, buckets:number}}
 */
function rollupAndPrune(beforeTs, { maxBuckets = 2000 } = {}) {
  const bucketList = db
    .prepare(
      `SELECT DISTINCT (ts / 3600000) * 3600000 AS hour_ts
         FROM switch_port_metrics
        WHERE ts < ?
        ORDER BY hour_ts ASC
        LIMIT ?`
    )
    .all(beforeTs, maxBuckets);
  if (!bucketList.length) return { rolled: 0, deleted: 0, buckets: 0 };

  const aggregate = db.prepare(
    `SELECT switch_id, if_index,
            AVG(rx_bps) AS rx_avg, AVG(tx_bps) AS tx_avg,
            MAX(rx_bps) AS rx_peak, MAX(tx_bps) AS tx_peak,
            AVG(util_pct) AS util_avg, COUNT(*) AS samples
       FROM switch_port_metrics
      WHERE ts >= ? AND ts < ?
      GROUP BY switch_id, if_index`
  );
  const upsert = db.prepare(
    `INSERT INTO switch_port_hourly
       (switch_id, if_index, hour_ts, rx_avg_bps, tx_avg_bps, rx_peak_bps, tx_peak_bps, util_avg, samples)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(switch_id, if_index, hour_ts) DO UPDATE SET
       rx_avg_bps = (
         COALESCE(switch_port_hourly.rx_avg_bps, 0) * switch_port_hourly.samples +
         COALESCE(excluded.rx_avg_bps, 0) * excluded.samples
       ) / MAX(1, switch_port_hourly.samples + excluded.samples),
       tx_avg_bps = (
         COALESCE(switch_port_hourly.tx_avg_bps, 0) * switch_port_hourly.samples +
         COALESCE(excluded.tx_avg_bps, 0) * excluded.samples
       ) / MAX(1, switch_port_hourly.samples + excluded.samples),
       rx_peak_bps = MAX(COALESCE(switch_port_hourly.rx_peak_bps, 0), COALESCE(excluded.rx_peak_bps, 0)),
       tx_peak_bps = MAX(COALESCE(switch_port_hourly.tx_peak_bps, 0), COALESCE(excluded.tx_peak_bps, 0)),
       util_avg = (
         COALESCE(switch_port_hourly.util_avg, 0) * switch_port_hourly.samples +
         COALESCE(excluded.util_avg, 0) * excluded.samples
       ) / MAX(1, switch_port_hourly.samples + excluded.samples),
       samples = switch_port_hourly.samples + excluded.samples`
  );
  const removeRaw = db.prepare('DELETE FROM switch_port_metrics WHERE ts >= ? AND ts < ?');

  let rolled = 0;
  let deleted = 0;
  for (const { hour_ts: hourTs } of bucketList) {
    const from = Number(hourTs);
    const to = from + 3600000;
    transaction(() => {
      const rows = aggregate.all(from, to);
      for (const r of rows) {
        upsert.run(
          r.switch_id,
          r.if_index,
          from,
          r.rx_avg ?? null,
          r.tx_avg ?? null,
          r.rx_peak ?? null,
          r.tx_peak ?? null,
          r.util_avg ?? null,
          Number(r.samples) || 0
        );
        rolled += 1;
      }
      deleted += removeRaw.run(from, to).changes;
    });
  }
  return { rolled, deleted, buckets: bucketList.length };
}

/**
 * نگهداشت: رول‌آپ و حذف خام (اتمیک، سطل‌به‌سطل)، سپس پاک‌سازی جدول‌های دیگر.
 * @returns {{rolled:number, deleted:number, buckets:number}}
 */
export function pruneSwitchMetrics({ rawHours = 48, hourlyDays = 30, eventDays = 90, pollDays = 7, now: explicitNow = null } = {}) {
  const now = Number.isFinite(Number(explicitNow)) && explicitNow !== null ? Number(explicitNow) : Date.now();
  const rawBefore = now - Math.max(1, rawHours) * HOUR;
  // مرز به ابتدای سطل ساعتی گرد می‌شود تا سطل نیمه‌کاره هرگز تجمیع/حذف نشود.
  const cutoffHour = Math.floor(rawBefore / HOUR) * HOUR;
  const { rolled, deleted, buckets } = rollupAndPrune(cutoffHour);

  db.prepare('DELETE FROM switch_port_hourly WHERE hour_ts < ?').run(now - Math.max(2, hourlyDays) * 24 * HOUR);
  db.prepare('DELETE FROM switch_events WHERE at < ?').run(now - Math.max(7, eventDays) * 24 * HOUR);
  db.prepare('DELETE FROM switch_polls WHERE started_at < ?').run(now - Math.max(1, pollDays) * 24 * HOUR);
  try {
    db.exec('PRAGMA optimize');
  } catch {
    /* بی‌اثر */
  }
  return { rolled, deleted, buckets };
}

export { countsOf, normalizePortName, portKindOf, stackMemberOf, familyOf, hostLooksValid };

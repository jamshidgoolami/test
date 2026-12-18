/**
 * NetWatch — هشدارهای ماژول سوییچ
 * ----------------------------------------------------------------
 * از همان جدول alerts استفاده می‌شود تا مرکز هشدار موجود بدون تغییر نمایش
 * دهد؛ `switch_id` تازه اضافه شده و `duplicate_key` از باز شدن هشدار تکراری
 * جلوگیری می‌کند. resolved شدن خودکار فقط برای هشدارهای همین ماژول است.
 */
import { db } from '../db.js';
import { LIMITS } from './oids.js';

const kinds = new Set([
  'switch_unreachable',
  'switch_port_down',
  'switch_port_flap',
  'switch_port_errors',
  'switch_poe_budget',
  'switch_neighbor_lost',
  'switch_mac_limit',
]);

export function switchDuplicateKey(switchId, kind) {
  return `switch:${switchId}:${kind}`;
}

export function openSwitchAlert({ switchId, deviceId = null, kind, severity = 'warning', title, message = '', value = null }) {
  if (!kinds.has(kind)) return null;
  const duplicateKey = switchDuplicateKey(switchId, kind);
  const existing = db
    .prepare("SELECT id FROM alerts WHERE duplicate_key = ? AND status IN ('active','acknowledged') LIMIT 1")
    .get(duplicateKey);
  if (existing) return { id: existing.id, created: false };
  const now = Date.now();
  const info = db
    .prepare(
      `INSERT INTO alerts(device_id, switch_id, severity, kind, title, message, value, created_at, status, notified, duplicate_key)
       VALUES (?,?,?,?,?,?,?,?,'active',0,?)`
    )
    .run(deviceId, switchId, severity, kind, title, String(message).slice(0, 500), value, now, duplicateKey);
  return { id: Number(info.lastInsertRowid), created: true };
}

export function resolveSwitchAlert(switchId, kind, note = '') {
  const duplicateKey = switchDuplicateKey(switchId, kind);
  const now = Date.now();
  const info = db
    .prepare(
      `UPDATE alerts SET status = 'resolved', resolved_at = ?,
         message = CASE WHEN ? = '' THEN message ELSE message || ' — ' || ? END
       WHERE duplicate_key = ? AND status IN ('active','acknowledged')`
    )
    .run(now, note, note, duplicateKey);
  return info.changes;
}

/** پس از شکست متوالی Poll. */
export function alertUnreachable(row) {
  if (Number(row.consecutive_failures || 0) < 3) return null;
  return openSwitchAlert({
    switchId: row.id,
    deviceId: row.device_id ?? null,
    kind: 'switch_unreachable',
    severity: 'critical',
    title: `سوییچ ${row.name} پاسخ نمی‌دهد`,
    message: `${row.consecutive_failures} پول متوالی ناموفق — ${row.last_poll_error_code || 'SNMP_TIMEOUT'}`,
  });
}

/** پس از Poll موفق؛ هشدار قطعی را می‌بندد. */
export function alertRecovered(row) {
  return resolveSwitchAlert(row.id, 'switch_unreachable', 'پایش دوباره موفق شد.');
}

/** پورت تحت پایش که از up به down رفته است. */
export function alertPortDown(row, port) {
  return openSwitchAlert({
    switchId: row.id,
    deviceId: row.device_id ?? null,
    kind: 'switch_port_down',
    severity: 'warning',
    title: `قطع لینک ${port.name} در ${row.name}`,
    message: port.alias ? `الیاس: ${port.alias}` : 'لینک پورت از حالت up خارج شد.',
  });
}

/** توان PoE مصرفی نزدیک بودجهٔ دستگاه. */
export function alertPoeBudget(row, { budgetW, usedW } = {}) {
  const budget = Number(budgetW);
  const used = Number(usedW);
  if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(used)) return null;
  const pct = (used / budget) * 100;
  if (pct < 90) {
    resolveSwitchAlert(row.id, 'switch_poe_budget', 'مصرف PoE به محدودهٔ امن برگشت.');
    return null;
  }
  return openSwitchAlert({
    switchId: row.id,
    deviceId: row.device_id ?? null,
    kind: 'switch_poe_budget',
    severity: 'warning',
    title: `بودجهٔ PoE ${row.name} در آستانهٔ اشباع`,
    message: `${used.toFixed(0)} وات از ${budget.toFixed(0)} وات (${pct.toFixed(0)}٪) مصرف شده است.`,
    value: Math.round(pct),
  });
}

/** همسایهٔ LLDP که در این Poll ناپدید شده است. */
export function alertNeighborLost(row, lost = 0) {
  if (Number(lost) > 0) {
    return openSwitchAlert({
      switchId: row.id,
      deviceId: row.device_id ?? null,
      kind: 'switch_neighbor_lost',
      severity: 'warning',
      title: `${lost} همسایهٔ LLDP در ${row.name} ناپدید شد`,
      message: 'همسایه‌ای که پیش‌تر روی پورت دیده می‌شد، دیگر در پاسخ LLDP نیست.',
      value: Number(lost),
    });
  }
  resolveSwitchAlert(row.id, 'switch_neighbor_lost', 'همهٔ همسایه‌ها دوباره دیده شدند.');
  return null;
}

/** جدول MAC به سقف walk رسید (اطلاعاتی، نه خطا). */
export function alertMacLimit(row, macsSeen) {
  if (Number(macsSeen) < LIMITS.maxRows) {
    resolveSwitchAlert(row.id, 'switch_mac_limit', 'جدول MAC دوباره کامل خوانده شد.');
    return null;
  }
  return openSwitchAlert({
    switchId: row.id,
    deviceId: row.device_id ?? null,
    kind: 'switch_mac_limit',
    severity: 'info',
    title: `جدول MAC ${row.name} به سقف خواندن رسید`,
    message: `walk در ${LIMITS.maxRows} ردیف متوقف شد؛ ممکن است بخشی از MACها دیده نشوند.`,
    value: LIMITS.maxRows,
  });
}

/** چند پورت خطادار/پرنوسان یک هشدار تجمیعی می‌سازد. */
export function alertPortHealth(row, ports) {
  const errored = ports.filter((p) => Number(p.errors) > 0);
  if (errored.length) {
    openSwitchAlert({
      switchId: row.id,
      deviceId: row.device_id ?? null,
      kind: 'switch_port_errors',
      severity: 'warning',
      title: `${errored.length} پورت خطادار در ${row.name}`,
      message: errored
        .slice(0, 5)
        .map((p) => `${p.name} (${p.errors})`)
        .join('، '),
      value: errored.length,
    });
  } else {
    resolveSwitchAlert(row.id, 'switch_port_errors', 'خطای شمارشی پورت‌ها صفر شد.');
  }

  const flapping = ports.filter((p) => Number(p.flapCount) >= 4);
  if (flapping.length) {
    openSwitchAlert({
      switchId: row.id,
      deviceId: row.device_id ?? null,
      kind: 'switch_port_flap',
      severity: 'warning',
      title: `نوسان لینک در ${row.name}`,
      message: flapping
        .slice(0, 5)
        .map((p) => `${p.name}: ${p.flapCount} بار`)
        .join('، '),
      value: flapping.length,
    });
  }
}

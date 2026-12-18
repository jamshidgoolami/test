/**
 * NetWatch — زمان‌بند Polling سوییچ‌ها
 * ----------------------------------------------------------------
 * تیک ۵ ثانیه‌ای، حداکثر ۳ Poll هم‌زمان و انتخاب ردیف‌های سررسیده بر اساس
 * last_poll_at. علامت‌گذاری last_poll_at پیش از شبکه انجام می‌شود تا دو نمونه
 * هم‌زمان یک سوییچ را دوبار نخوانند.
 *
 * هر Poll یک session تازهٔ SNMPv3 می‌سازد؛ سوییچ کند فقط تا مهلت خودش طول
 * می‌کشد و بقیهٔ صف را قفل نمی‌کند.
 */
import { db } from '../db.js';
import { logEvent } from '../logger.mjs';
import { collectSwitch } from './collect.js';
import {
  alertMacLimit,
  alertNeighborLost,
  alertPoeBudget,
  alertPortDown,
  alertPortHealth,
  alertRecovered,
  alertUnreachable,
} from './alerts.js';
import { markPollFailure, markPollStart, pruneSwitchMetrics, secretsUsable, switchSecrets } from './store.js';

const TICK_MS = 5000;
const PRUNE_MS = 6 * 60 * 60 * 1000;

/** عدد محیطی با مرز؛ مقدار نامعتبر یا خارج از بازه به پیش‌فرض برمی‌گردد. */
function envInt(name, fallback, min, max) {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

/**
 * تعداد Poll هم‌زمان. برای ۲۰ سوییچ با تیک ۶۰ ثانیه‌ای، ۳ کافی است؛
 * بالاتر بردنش فقط صف UDP روی سوییچ‌های ضعیف می‌سازد.
 */
function concurrency() {
  return envInt('NETWATCH_SWITCH_CONCURRENCY', 3, 1, 10);
}

let timer = null;
let tickRunning = false;
let lastPruneAt = 0;
/** قفل درون‌فرآیندی برای Poll دستی هم‌زمان با تیک. */
const inFlight = new Set();

async function pollOne(row) {
  if (inFlight.has(row.id)) return;
  inFlight.add(row.id);
  const started = Date.now();
  markPollStart(row.id, started);
  try {
    if (!secretsUsable(row)) {
      markPollFailure(row.id, 'کلید SNMPv3 قابل رمزگشایی نیست (کلید اعتبارنامه عوض شده است).', 'SNMP_AUTH');
      const fresh = db.prepare('SELECT * FROM switches WHERE id = ?').get(row.id);
      if (fresh) alertUnreachable(fresh);
      return;
    }
    const result = await collectSwitch(row, switchSecrets(row));
    const fresh = db.prepare('SELECT * FROM switches WHERE id = ?').get(row.id);
    if (fresh) {
      alertRecovered(fresh);
      alertPortHealth(fresh, result.result.ports || []);
      for (const port of result.result.watchDown || []) alertPortDown(fresh, port);
      const facts = result.result.facts || {};
      alertPoeBudget(fresh, { budgetW: facts.poeBudgetW, usedW: facts.poeUsedW });
      alertNeighborLost(fresh, facts.lostNeighbors);
      alertMacLimit(fresh, facts.macsSeen);
    }
  } catch (error) {
    const code = error?.code || 'SNMP_STATUS';
    logEvent('warn', 'switch_poll_failed', { switchId: row.id, code, message: error?.message || String(error) });
    const fresh = db.prepare('SELECT * FROM switches WHERE id = ?').get(row.id);
    if (fresh) alertUnreachable(fresh);
  } finally {
    inFlight.delete(row.id);
  }
}

async function tick() {
  if (tickRunning) return;
  tickRunning = true;
  try {
    const now = Date.now();
    if (now - lastPruneAt > PRUNE_MS) {
      lastPruneAt = now;
      try {
        pruneSwitchMetrics({
          rawHours: envInt('NETWATCH_SWITCH_RAW_HOURS', 48, 1, 24 * 30),
          hourlyDays: envInt('NETWATCH_SWITCH_HOURLY_DAYS', 30, 2, 3650),
          eventDays: envInt('NETWATCH_SWITCH_EVENT_DAYS', 90, 7, 3650),
          pollDays: envInt('NETWATCH_SWITCH_POLL_DAYS', 30, 1, 3650),
        });
      } catch (e) {
        logEvent('warn', 'switch_metrics_prune_failed', { message: e.message });
      }
    }
    const due = db
      .prepare(
        `SELECT * FROM switches
          WHERE enabled = 1
            AND (last_poll_at IS NULL OR last_poll_at + poll_interval_sec * 1000 <= ?)
          ORDER BY COALESCE(last_poll_at, 0) ASC, id ASC
          LIMIT 8`
      )
      .all(now);
    const batch = concurrency();
    for (let i = 0; i < due.length; i += batch) {
      await Promise.all(due.slice(i, i + batch).map(pollOne));
    }
  } catch (e) {
    logEvent('error', 'switch_poller_tick_failed', { message: e.message });
  } finally {
    tickRunning = false;
  }
}

export function startSwitchPoller() {
  if (String(process.env.NETWATCH_SWITCH_POLL || '1') === '0') {
    return { stop() {} };
  }
  if (timer) return { stop() {} };
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  return {
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

/** برای مسیر «پایش فوری»: یک سوییچ را همین حالا بخوان. */
export async function pollSwitchNow(id) {
  const row = db.prepare('SELECT * FROM switches WHERE id = ?').get(Number(id));
  if (!row) return { ok: false, error: 'سوییچ یافت نشد.' };
  await pollOne(row);
  const fresh = db.prepare('SELECT * FROM switches WHERE id = ?').get(row.id);
  return {
    ok: Boolean(fresh?.last_poll_ok),
    error: fresh?.last_poll_error || '',
    errorCode: fresh?.last_poll_error_code || '',
    durationMs: fresh?.last_poll_ms ?? null,
  };
}

/** فقط برای تست‌ها: یک تیک دستی. */
export const __tick = tick;

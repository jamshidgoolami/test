/**
 * NetWatch — ریاضیات شمارندهٔ پورت
 * ----------------------------------------------------------------
 * شمارنده‌های ifHCInOctets/ifHCOutOctets از نوع Counter64 هستند و در JS به‌صورت
 * Number دقیق نیستند. این ماژول همه‌چیز را با BigInt حساب می‌کند و در نهایت
 * فقط بیت‌بر‌ثانیه (که در محدودهٔ امن Number است) بیرون می‌دهد.
 *
 * سه حالت مهم:
 *   • reset: شمارنده کوچک‌تر از نمونهٔ قبل شده (ری‌استارت یا ۳۲بیتی شدن)
 *   • wrap:  نمونهٔ قبل نزدیک سقف ۶۴بیتی و نمونهٔ فعلی کوچک است
 *   • gap:   فاصلهٔ زمانی بیش از ۱۰ برابر بازهٔ اسمی است (poll دیرکرده/خواب)
 */

const U64 = 1n << 64n;
const MAX_SAFE_BIGINT = 9007199254740991n;

/** رشته/عدد/BigInt را به BigInt امن تبدیل می‌کند؛ ورودی نامعتبر → null. */
export function toBigInt(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? BigInt(Math.trunc(value)) : null;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  try {
    return BigInt(text);
  } catch {
    return null;
  }
}

/**
 * Counter64/Counter32 خام net-snmp را به رشتهٔ اعشاری تبدیل می‌کند.
 *
 * net-snmp مقدار Counter64 را Buffer هشت‌اکتتی برمی‌گرداند (نه BigInt)؛ اگر
 * همان Buffer به String تبدیل شود، ریاضیات شمارنده null می‌شد و نرخ هیچ پورتی
 * روی سوییچ واقعی محاسبه نمی‌شد.
 */
export function counterText(value) {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const buffer = Buffer.from(value);
    if (buffer.length === 8) return buffer.readBigUInt64BE(0).toString();
    if (buffer.length === 4) return String(buffer.readUInt32BE(0));
    return null;
  }
  const big = toBigInt(value);
  return big === null ? null : big.toString();
}

export function bigIntToSafeNumber(value) {
  if (typeof value === 'bigint') return Number(value > MAX_SAFE_BIGINT ? MAX_SAFE_BIGINT : value);
  return Number(value) || 0;
}

/**
 * اختلاف دو شمارنده با تشخیص wrap/reset.
 * @returns {{delta: bigint|null, reset: boolean, wrapped: boolean}}
 */
export function counterDelta(previous, current) {
  const prev = toBigInt(previous);
  const curr = toBigInt(current);
  if (prev === null || curr === null) return { delta: null, reset: false, wrapped: false };
  if (curr >= prev) return { delta: curr - prev, reset: false, wrapped: false };
  // کاهش: یا reset است یا wrap. اگر نمونهٔ قبل در نیمهٔ بالای فضای ۶۴بیتی
  // باشد، احتمال wrap بیشتر است؛ در هر دو حالت اختلاف یک‌بار مصرف می‌شود.
  if (prev > U64 / 2n) return { delta: U64 - prev + curr, reset: false, wrapped: true };
  return { delta: null, reset: true, wrapped: false };
}

/**
 * نرخ یک پورت را بر اساس نمونهٔ قبلی محاسبه می‌کند.
 * - bps با اختلاف زمانی واقعی حساب می‌شود، نه بازهٔ اسمی.
 * - اگر شمارنده reset شده باشد، نرخ این نمونه ثبت نمی‌شود (null) ولی
 *   baseline در DB به‌روز می‌شود.
 * - اگر capacity نامعلوم باشد (سرعت ۰)، util خالی می‌ماند.
 *
 * @returns {{rxBps: number|null, txBps: number|null, utilPct: number|null,
 *            rxDelta: number|null, txDelta: number|null, reset: boolean}}
 */
export function computePortRate({
  prevRx,
  prevTx,
  prevAt,
  rx,
  tx,
  now,
  capacityBps,
  nominalIntervalMs = 60000,
}) {
  const empty = { rxBps: null, txBps: null, utilPct: null, rxDelta: null, txDelta: null, reset: false };
  if (rx === null || rx === undefined || tx === null || tx === undefined) return empty;
  if (!Number.isFinite(now) || !Number.isFinite(prevAt) || prevAt <= 0) return empty;

  const seconds = (now - prevAt) / 1000;
  if (!(seconds > 0)) return empty;
  if (seconds > Math.max(600, (nominalIntervalMs / 1000) * 10)) return empty;

  const rxDelta = counterDelta(prevRx, rx);
  const txDelta = counterDelta(prevTx, tx);
  const reset = rxDelta.reset || txDelta.reset;

  const rxBytes = rxDelta.delta === null ? 0n : rxDelta.delta;
  const txBytes = txDelta.delta === null ? 0n : txDelta.delta;
  const rxBps = Math.round((Number(rxBytes) * 8) / seconds);
  const txBps = Math.round((Number(txBytes) * 8) / seconds);

  let utilPct = null;
  if (Number.isFinite(capacityBps) && capacityBps > 0) {
    const busiest = Math.max(rxBps, txBps);
    utilPct = Math.min(100, Math.round((busiest / capacityBps) * 1000) / 10);
  }

  return {
    rxBps: reset ? null : rxBps,
    txBps: reset ? null : txBps,
    utilPct: reset ? null : utilPct,
    rxDelta: reset ? null : bigIntToSafeNumber(rxBytes),
    txDelta: reset ? null : bigIntToSafeNumber(txBytes),
    reset,
  };
}

/** پیام بخشِ وضعیت پورت؛ همان شش وضعیت قرارداد UI. */
export function portState({ adminUp, operUp, errors = 0, rxBps, txBps, macCount = 0 }) {
  if (!adminUp) return 'disabled';
  if (!operUp) return 'down';
  if (Number(errors) > 0) return 'error';
  const busy = Number(rxBps || 0) + Number(txBps || 0) > 0 || Number(macCount) > 0;
  return busy ? 'active' : 'idle';
}

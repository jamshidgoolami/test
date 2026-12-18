/**
 * آزمون واحد ریاضیات شمارنده: wrap، reset، نرخ واقعی، سرعت نامعلوم.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computePortRate, counterDelta, counterText, portState, toBigInt } from '../../switch-monitoring/counters.js';

const U64 = 1n << 64n;

test('toBigInt: رشتهٔ بزرگ و نامعتبر', () => {
  assert.equal(toBigInt('18446744073709551615'), U64 - 1n);
  assert.equal(toBigInt('-1'), null);
  assert.equal(toBigInt('12.5'), null);
  assert.equal(toBigInt(null), null);
});

test('counterDelta: افزایش عادی، reset و wrap ۶۴بیتی', () => {
  assert.deepEqual(counterDelta('1000', '1600'), { delta: 600n, reset: false, wrapped: false });
  // کاهش با baseline کوچک = ری‌استارت شمارنده
  assert.deepEqual(counterDelta('900', '10'), { delta: null, reset: true, wrapped: false });
  // کاهش از نزدیک سقف = wrap
  const wrapped = counterDelta(String(U64 - 10n), '5');
  assert.equal(wrapped.wrapped, true);
  assert.equal(wrapped.reset, false);
  assert.equal(wrapped.delta, 15n);
});

test('computePortRate: نرخ با Δt واقعی و بدون util وقتی سرعت نامعلوم است', () => {
  const rate = computePortRate({
    prevRx: '0',
    prevTx: '0',
    prevAt: 1_000_000,
    rx: '750000000', // 750 MB در ۶۰ ثانیه = 100 Mbps
    tx: '375000000', // 50 Mbps
    now: 1_060_000,
    capacityBps: 1_000_000_000,
  });
  assert.equal(rate.rxBps, 100_000_000);
  assert.equal(rate.txBps, 50_000_000);
  assert.equal(rate.utilPct, 10);
  assert.equal(rate.reset, false);

  const unknownSpeed = computePortRate({
    prevRx: '0',
    prevTx: '0',
    prevAt: 1_000_000,
    rx: '750000000',
    tx: '0',
    now: 1_060_000,
    capacityBps: null,
  });
  assert.equal(unknownSpeed.rxBps, 100_000_000);
  assert.equal(unknownSpeed.utilPct, null);
});

test('computePortRate: نمونهٔ اول، reset و gap بزرگ نرخ نمی‌سازند', () => {
  const first = computePortRate({ prevRx: null, prevTx: null, prevAt: null, rx: '100', tx: '100', now: 2, capacityBps: 1e9 });
  assert.equal(first.rxBps, null);

  const reset = computePortRate({
    prevRx: '9000000',
    prevTx: '8000000',
    prevAt: 1_000_000,
    rx: '10',
    tx: '20',
    now: 1_060_000,
    capacityBps: 1e9,
  });
  assert.equal(reset.reset, true);
  assert.equal(reset.rxBps, null, 'پس از reset نرخ ثبت نمی‌شود');

  const gap = computePortRate({
    prevRx: '0',
    prevTx: '0',
    prevAt: 1_000_000,
    rx: '1000',
    tx: '1000',
    now: 1_000_000 + 11 * 60_000,
    capacityBps: 1e9,
  });
  assert.equal(gap.rxBps, null, 'وقفهٔ بیش از ۱۰ دوره پذیرفته نمی‌شود');
});

test('counterText: Buffer خروجی net-snmp به رشتهٔ اعشاری', () => {
  const u64 = Buffer.alloc(8);
  u64.writeBigUInt64BE(18446744073709551615n);
  assert.equal(counterText(u64), '18446744073709551615');

  const u32 = Buffer.alloc(4);
  u32.writeUInt32BE(4294967295);
  assert.equal(counterText(u32), '4294967295');

  assert.equal(counterText(12n), '12');
  assert.equal(counterText(34), '34');
  assert.equal(counterText('56'), '56');
  assert.equal(counterText(null), null);
  assert.equal(counterText(Buffer.alloc(3)), null, 'طول نامعتبر باید null شود');
});

test('portState: شش وضعیت قرارداد', () => {
  assert.equal(portState({ adminUp: false, operUp: false }), 'disabled');
  assert.equal(portState({ adminUp: true, operUp: false }), 'down');
  assert.equal(portState({ adminUp: true, operUp: true, errors: 2 }), 'error');
  assert.equal(portState({ adminUp: true, operUp: true, rxBps: 10, txBps: 0 }), 'active');
  assert.equal(portState({ adminUp: true, operUp: true, rxBps: 0, txBps: 0, macCount: 3 }), 'active');
  assert.equal(portState({ adminUp: true, operUp: true, rxBps: 0, txBps: 0, macCount: 0 }), 'idle');
});

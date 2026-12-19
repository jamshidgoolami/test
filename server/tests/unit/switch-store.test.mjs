/**
 * آزمون واحد لایهٔ دادهٔ سوییچ (بدون سرور و بدون شبکه).
 * مسیر داده پیش از import شدن db.js تنظیم می‌شود تا پایگاه‌دادهٔ پروژه لمس نشود.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir } from '../helpers.mjs';

const dir = useTempDataDir('switch-store');

const store = await import('../../switch-monitoring/store.js');
const { db } = await import('../../db.js');

const AUTH_KEY = 'auth-passphrase-1';
const PRIV_KEY = 'priv-passphrase-1';

function input(overrides = {}) {
  return {
    name: 'TEST-SW-1',
    host: '127.0.0.1',
    family: 'cbs350',
    model: 'CBS350-24P-4G',
    location: 'آزمون',
    role: 'دسترسی',
    mgmtVlan: 99,
    pollIntervalSec: 60,
    timeoutMs: 500,
    retries: 0,
    snmpUser: 'netwatch-ro',
    authProto: 'sha256',
    privProto: 'aes256',
    authKey: AUTH_KEY,
    privKey: PRIV_KEY,
    ...overrides,
  };
}

function port(ifIndex, extra = {}) {
  return {
    ifIndex,
    name: `Gi1/0/${ifIndex}`,
    rawName: `gi1/0/${ifIndex}`,
    alias: '',
    ifType: 6,
    member: 1,
    kind: 'copper',
    adminUp: true,
    operUp: true,
    speedMbps: 1000,
    duplex: 'full',
    vlan: 10,
    vlanMode: 'access',
    bridgePort: ifIndex,
    capacityBps: 1_000_000_000,
    rxOctets: '0',
    txOctets: '0',
    inErrors: 0,
    outErrors: 0,
    inDiscards: 0,
    outDiscards: 0,
    crcErrors: 0,
    poeWatts: null,
    macCount: 0,
    ...extra,
  };
}

function snapshot(at, ports, macs = []) {
  return {
    at,
    startedAt: at,
    durationMs: 20,
    system: {
      sysName: 'TEST-SW-1',
      sysDescr: 'Cisco CBS350 Series Managed Switch, Firmware 3.2.0.94',
      sysObjectId: '1.3.6.1.4.1.9.1.2675',
      uptimeSec: 3600,
      bootAt: at - 3_600_000,
      model: 'CBS350',
      firmware: '3.2.0.94',
      hardware: 'V01',
      serial: 'FOC1234',
      family: 'cbs350',
      tempC: 41,
      psuStatus: 'ok',
      fanStatus: 'ok',
      poeBudgetW: 370,
      poeUsedW: 20,
    },
    ports,
    macs,
    neighbors: [],
  };
}

let created = null;
// زمان آزمون ثابت است تا نتیجه به ساعت دیوار یا ترتیب آزمون‌ها وابسته نباشد.
const NOW = Date.parse('2026-12-19T02:00:47Z');
Date.now = () => NOW;
const t0 = NOW - 120_000;

test('createSwitch: رازها رمز می‌شوند و در پاسخ عمومی نمی‌آیند', () => {
  created = store.createSwitch(input());
  assert.equal(created.name, 'TEST-SW-1');
  assert.equal(created.source, 'snmp');
  assert.equal(created.counts.total, 0);
  assert.equal(created.health, 'unknown');
  const json = JSON.stringify(created);
  assert.ok(!json.includes(AUTH_KEY), 'کلید احراز نباید در پاسخ باشد');
  assert.ok(!json.includes(PRIV_KEY));

  const row = store.getSwitchRow(created.id);
  assert.ok(row.auth_enc && row.auth_enc !== AUTH_KEY);
  assert.ok(!row.auth_enc.includes(AUTH_KEY));
  const secrets = store.switchSecrets(row);
  assert.equal(secrets.authKey, AUTH_KEY);
  assert.equal(secrets.privKey, PRIV_KEY);
  assert.equal(store.secretsUsable(row), true);
});

test('createSwitch: آدرس تکراری و اعتبارنامهٔ ناقص رد می‌شوند', () => {
  assert.throws(() => store.createSwitch(input()), (e) => e.status === 409);
  assert.throws(
    () => store.createSwitch(input({ host: '10.9.9.9', authKey: '' })),
    (e) => e.status === 400 && /کلید احراز/.test(e.message)
  );
  assert.throws(
    () => store.createSwitch(input({ host: 'not a host!' })),
    (e) => e.status === 400 && /آدرس/.test(e.message)
  );
});

test('saveCollection: نرخ، شمارش، وضعیت و سری زمانی', () => {
  const row = store.getSwitchRow(created.id);
  store.saveCollection(row, snapshot(t0, [port(1), port(2, { operUp: false })]));

  const second = snapshot(t0 + 60_000, [
    port(1, { rxOctets: '750000000', txOctets: '375000000' }),
    port(2, { operUp: false }),
  ]);
  second.macs = [
    { mac: 'AA:BB:CC:DD:EE:01', vlan: 10, ifIndex: 1, portName: 'Gi1/0/1', type: 'dynamic' },
    { mac: 'AA:BB:CC:DD:EE:01', vlan: 10, ifIndex: 2, portName: 'Gi1/0/2', type: 'dynamic' },
  ];
  const result = store.saveCollection(row, second);

  const detail = store.getSwitchDetail(created.id);
  assert.equal(detail.counts.total, 2);
  assert.equal(detail.counts.up, 1);
  assert.equal(detail.counts.down, 1);
  assert.equal(detail.counts.active, 1);
  assert.equal(detail.ports[0].rxBps, 100_000_000);
  assert.equal(detail.ports[0].txBps, 50_000_000);
  assert.equal(detail.ports[0].state, 'active');
  assert.equal(detail.ports[1].state, 'down');
  assert.equal(detail.system.stackMembers, 1);
  assert.equal(detail.system.poeBudgetW, 370);
  assert.equal(result.ports.length, 2);

  // MAC تکراری روی دو پورت باید علامت‌گذاری شود
  const macs = store.macsFor(created.id);
  assert.equal(macs.length, 2);
  assert.ok(macs.every((m) => m.duplicate === true));

  // سری زمانی گروهی
  const series = store.seriesFor(created.id, '1h');
  assert.equal(series.bucketMs, 60_000);
  assert.ok(series.series['1'], 'سری پورت ۱ باید وجود داشته باشد');
  assert.ok(series.series['1'].rx.some((v) => v === 100_000_000));
});

test('saveCollection: قطع ناگهانی لینک رویداد می‌سازد و watchDown برمی‌گرداند', () => {
  store.setPortWatch(created.id, 1, true);
  const row = store.getSwitchRow(created.id);
  const result = store.saveCollection(
    row,
    snapshot(t0 + 120_000, [port(1, { operUp: false, adminUp: true }), port(2, { operUp: false })])
  );
  assert.equal(result.watchDown.length, 1);
  assert.equal(result.watchDown[0].name, 'Gi1/0/1');
  const events = store.eventsFor(created.id);
  assert.ok(events.some((e) => e.kind === 'link' && /قطع/.test(e.message)));
});

test('markPollFailure: وضعیت کهنه/خطا و poll ناموفق ثبت می‌شود', () => {
  store.markPollFailure(created.id, 'timeout', 'SNMP_TIMEOUT', 500);
  const row = store.getSwitchRow(created.id);
  assert.equal(row.last_poll_ok, 0);
  assert.equal(row.last_poll_error_code, 'SNMP_TIMEOUT');
  const summary = store.publicSummary(row);
  assert.equal(summary.health, 'critical');
  assert.equal(summary.stale, true);
  assert.ok(store.pollsFor(created.id).some((p) => p.ok === false));
});

test('updateSwitch: چرخش کلید و تغییر نام', () => {
  const updated = store.updateSwitch(created.id, { name: 'TEST-SW-1B', authKey: 'new-auth-passphrase', privKey: '' });
  assert.equal(updated.name, 'TEST-SW-1B');
  const secrets = store.switchSecrets(store.getSwitchRow(created.id));
  assert.equal(secrets.authKey, 'new-auth-passphrase');
  assert.equal(secrets.privKey, PRIV_KEY, 'کلید خالی نباید بازنویسی شود');
});

test('pruneSwitchMetrics: سطل مرزی نیمه‌کاره تجمیع نمی‌شود', () => {
  const HOUR = 3_600_000;
  // متریک‌های آزمون‌های قبلی ممکن است در سطل مرزی بیفتند؛ فقط دادهٔ این آزمون را می‌سنجیم.
  db.prepare('DELETE FROM switch_port_metrics').run();
  // مرز prune با rawHours=1 برابر است با ابتدای ساعتی که «یک ساعت پیش» در آن است.
  const cutoffHour = Math.floor((NOW - HOUR) / HOUR) * HOUR;
  const base = cutoffHour - 2 * HOUR; // دو سطل کامل پیش از مرز
  const insert = db.prepare(
    `INSERT OR REPLACE INTO switch_port_metrics
       (switch_id, if_index, ts, rx_bps, tx_bps, util_pct, rx_delta_bytes, tx_delta_bytes, errors, discards)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  );
  const sid = created.id;
  for (let h = 0; h < 2; h += 1) {
    for (let m = 0; m < 60; m += 1) {
      insert.run(sid, 1, base + h * HOUR + m * 60_000, 1000, 500, 1, 0, 0, 0, 0);
    }
  }
  // سطل مرزی = ساعتی که مرز در ابتدای آن است و هنوز کامل نشده؛ فقط نیمهٔ
  // اولش پر است. این سطل نباید تجمیع یا حذف شود.
  for (let m = 0; m < 30; m += 1) {
    insert.run(sid, 1, cutoffHour + m * 60_000, 9999, 9999, 9, 0, 0, 0, 0);
  }

  const result = store.pruneSwitchMetrics({ rawHours: 1, hourlyDays: 30, eventDays: 90, pollDays: 30, now: NOW });
  assert.equal(result.buckets, 2, 'فقط دو سطل کامل باید بررسی شوند');
  assert.equal(result.rolled, 2);

  const hourly = db
    .prepare('SELECT hour_ts, rx_avg_bps, samples FROM switch_port_hourly WHERE switch_id = ? AND if_index = 1 ORDER BY hour_ts')
    .all(sid);
  assert.equal(hourly.length, 2);
  assert.equal(hourly[0].hour_ts, base);
  assert.equal(hourly[0].samples, 60);
  assert.equal(hourly[0].rx_avg_bps, 1000, 'میانگین نباید با سطل مرزی آلوده شود');
  assert.ok(!hourly.some((r) => r.hour_ts === cutoffHour), 'سطل مرزی نباید تجمیع شود');

  // دقیقه‌های سطل مرزی باید دست‌نخورده بمانند (داخل همان سطل، نه ردیف‌های
  // دیگر آزمون‌ها که با ts نزدیک «الان» نوشته شده‌اند).
  const leftover = db
    .prepare('SELECT COUNT(*) AS c FROM switch_port_metrics WHERE switch_id = ? AND if_index = 1 AND ts >= ? AND ts < ?')
    .get(sid, cutoffHour, cutoffHour + HOUR);
  assert.equal(leftover.c, 30, 'دقیقه‌های سطل مرزی نباید حذف شوند');
});

test('pruneSwitchMetrics: اجرای دوباره samples را دو برابر نمی‌کند', () => {
  const sid = created.id;
  const pick = () =>
    db
      .prepare('SELECT samples FROM switch_port_hourly WHERE switch_id = ? AND if_index = 1 ORDER BY hour_ts LIMIT 1')
      .get(sid);
  const before = pick();
  store.pruneSwitchMetrics({ rawHours: 1, hourlyDays: 30, eventDays: 90, pollDays: 30, now: NOW });
  store.pruneSwitchMetrics({ rawHours: 1, hourlyDays: 30, eventDays: 90, pollDays: 30, now: NOW });
  assert.deepEqual(pick(), before, 'اجرای بی‌داده نباید شمارش را زیاد کند');
});

test('pruneSwitchMetrics: مرز ساعت در دقیقهٔ ۰۰، ۳۰ و لحظهٔ گذر از ساعت درست است', () => {
  const HOUR = 3_600_000;
  const insert = db.prepare(
    `INSERT OR REPLACE INTO switch_port_metrics
       (switch_id, if_index, ts, rx_bps, tx_bps, util_pct, rx_delta_bytes, tx_delta_bytes, errors, discards)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  );
  // مرزها: دقیقهٔ ۰۰ ساعت، دقیقهٔ ۳۰، یک میلی‌ثانیه قبل و بعد از مرز ساعت
  const cases = [
    { now: Date.parse('2026-12-19T03:00:00.000Z'), label: 'دقیقهٔ ۰۰' },
    { now: Date.parse('2026-12-19T03:30:00.000Z'), label: 'دقیقهٔ ۳۰' },
    { now: Date.parse('2026-12-19T04:00:00.000Z') - 1, label: 'قبل از مرز' },
    { now: Date.parse('2026-12-19T04:00:00.000Z') + 1, label: 'بعد از مرز' },
  ];
  for (let index = 0; index < cases.length; index += 1) {
    const { now, label } = cases[index];
    // فقط ردیف‌های همین سناریو در جدول باشند تا شمارش سطل‌ها مستقل از آزمون‌های قبل باشد.
    db.prepare('DELETE FROM switch_port_metrics').run();
    const sw = store.createSwitch(input({ name: `BOUND-${index}`, host: `10.10.10.${index + 1}` }));
    const cutoffHour = Math.floor((now - HOUR) / HOUR) * HOUR;
    const base = cutoffHour - 2 * HOUR;
    for (let h = 0; h < 2; h += 1) {
      for (let m = 0; m < 60; m += 1) {
        insert.run(sw.id, 1, base + h * HOUR + m * 60_000, 1000, 500, 1, 0, 0, 0, 0);
      }
    }
    for (let m = 0; m < 30; m += 1) {
      insert.run(sw.id, 1, cutoffHour + m * 60_000, 9999, 9999, 9, 0, 0, 0, 0);
    }
    const result = store.pruneSwitchMetrics({ rawHours: 1, hourlyDays: 30, eventDays: 90, pollDays: 30, now });
    assert.equal(result.buckets, 2, label);
    assert.equal(result.rolled, 2, label);
    const hourly = db
      .prepare('SELECT hour_ts FROM switch_port_hourly WHERE switch_id = ? AND if_index = 1 ORDER BY hour_ts')
      .all(sw.id);
    assert.deepEqual(hourly.map((r) => r.hour_ts), [base, base + HOUR], label);
    const leftover = db
      .prepare('SELECT COUNT(*) AS c FROM switch_port_metrics WHERE switch_id = ? AND if_index = 1 AND ts >= ? AND ts < ?')
      .get(sw.id, cutoffHour, cutoffHour + HOUR);
    assert.equal(leftover.c, 30, label);
    store.deleteSwitch(sw.id);
  }
});

test('deleteSwitch: پورت‌ها و متریک‌ها cascade حذف می‌شوند', () => {
  const id = created.id;
  assert.equal(store.deleteSwitch(id), true);
  assert.equal(store.getSwitchRow(id), null);
  const left = db.prepare('SELECT COUNT(*) AS c FROM switch_ports WHERE switch_id = ?').get(id);
  assert.equal(left.c, 0);
  const metrics = db.prepare('SELECT COUNT(*) AS c FROM switch_port_metrics WHERE switch_id = ?').get(id);
  assert.equal(metrics.c, 0);
});

test('cleanup', () => {
  cleanupDir(dir);
});

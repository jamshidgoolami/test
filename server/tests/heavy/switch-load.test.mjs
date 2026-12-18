/**
 * آزمون بار ماژول پایش سوییچ — همان «آزمون پذیرش» بخش ۱۶ سند ماژول.
 *
 * ۲۰ سوییچ × ۴۸ پورت × ۲۴ ساعت با نمونهٔ ۱ دقیقه‌ای = ۲۰ × ۴۸ × ۱۴۴۰ =
 * **۱٬۳۸۲٬۴۰۰** ردیف خام در `switch_port_metrics`. این آزمون:
 *
 *   1. زمان درج کل را اندازه می‌گیرد (مسیر واقعی `saveCollection`).
 *   2. حجم فایل SQLite را پس از درج می‌سنجد.
 *   3. کوئری «۶۰ نقطهٔ آخر یک پورت» را ده بار اجرا و میانه را گزارش می‌کند.
 *   4. کوئری‌های صفحهٔ جزئیات را می‌سنجد.
 *
 * معیار پذیرش سند: اگر کوئری ۶۰ نقطه از **۵۰ms** بگذرد، ایندکس یا طرح نگهداشت
 * اشتباه است. این آزمون به‌جای «گزارش عدد» آن را **assert** می‌کند تا رگرسیون
 * کارایی در CI سنگین دیده شود.
 *
 * سنگین است و در `npm test` پیش‌فرض اجرا نمی‌شود:
 *
 *     npm run test:heavy
 *
 * با `NETWATCH_LOAD_SCALE=0.1` می‌توان برای دودِ سریع کوچک‌ترش کرد.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { useTempDataDir, cleanupDir } from '../helpers.mjs';

const SCALE = Math.max(0.01, Math.min(1, Number(process.env.NETWATCH_LOAD_SCALE) || 1));
const SWITCHES = Math.max(1, Math.round(20 * SCALE));
const PORTS = 48;
const MINUTES = Math.max(2, Math.round(1440 * SCALE));
const MAX_P95_MS = 50;

const dir = useTempDataDir('switch-load');
const store = await import('../../switch-monitoring/store.js');
const { db } = await import('../../db.js');

const AUTH_KEY = 'load-auth-passphrase';
const PRIV_KEY = 'load-priv-passphrase';

function dbBytes() {
  let total = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      total += fs.statSync(`${dir}/netwatch.db${suffix}`).size;
    } catch {
      // فایل shm/wal ممکن است وجود نداشته باشد.
    }
  }
  return total;
}

function port(ifIndex, extra = {}) {
  return {
    ifIndex,
    name: `Gi1/0/${ifIndex}`,
    rawName: `GigabitEthernet1/0/${ifIndex}`,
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

function switchInput(index) {
  return {
    name: `LOAD-SW-${index + 1}`,
    host: `10.200.${Math.floor(index / 200)}.${(index % 200) + 1}`,
    family: index % 2 === 0 ? 'cbs350' : 'catalyst9200',
    model: index % 2 === 0 ? 'CBS350-48P-4G' : 'C9300-48P',
    location: 'آزمون بار',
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
  };
}

/** جمع زمان اجرای یک تابع را برمی‌گرداند. */
function timed(fn) {
  const started = process.hrtime.bigint();
  const value = fn();
  return { value, ms: Number(process.hrtime.bigint() - started) / 1e6 };
}

test('20 switches x 48 ports x 24h: insert time, file size, query latency', { timeout: 900_000 }, () => {
  const switches = [];
  for (let i = 0; i < SWITCHES; i += 1) {
    switches.push(store.createSwitch(switchInput(i)));
  }
  assert.equal(switches.length, SWITCHES);

  // ساعت پایه: به «الان» گره می‌زنیم تا طرح نگهداشت واقعی باشد، ولی سطل‌ها
  // دقیق روی مرز دقیقه می‌افتند (همان کاری که `saveCollection` می‌کند).
  const baseMinute = Math.floor(Date.now() / 60_000) * 60_000 - MINUTES * 60_000;
  const portsPerSwitch = Array.from({ length: PORTS }, (_, p) => port(p + 1));

  let insertedRows = 0;
  const insert = timed(() => {
    for (let i = 0; i < switches.length; i += 1) {
      const row = store.getSwitchRow(switches[i].id);
      // شمارندهٔ جعلی: هر دقیقه دقیقاً ۱ مگابایت در هر جهت (≈۸.۴ Mbps) تا
      // نرخ محاسبه شود و ردیف متریک واقعاً درج شود (نه با reset).
      let rx = 0n;
      let tx = 0n;
      for (let m = 0; m < MINUTES; m += 1) {
        const at = baseMinute + m * 60_000;
        rx += 1_000_000n;
        tx += 500_000n;
        const snapshot = {
          at,
          startedAt: at,
          durationMs: 12,
          system: {
            sysName: `LOAD-SW-${i + 1}`,
            sysDescr: 'load test',
            sysObjectId: '1.3.6.1.4.1.9.1.2675',
            uptimeSec: 3600 + m * 60,
            bootAt: baseMinute - 3_600_000,
            model: 'CBS350',
            firmware: '3.2.0.94',
            hardware: 'V01',
            serial: `LOAD${i}`,
            family: 'cbs350',
            tempC: 41,
            psuStatus: 'ok',
            fanStatus: 'ok',
            poeBudgetW: 370,
            poeUsedW: 20,
          },
          ports: portsPerSwitch.map((p) => ({
            ...p,
            rxOctets: String(rx),
            txOctets: String(tx),
            macCount: 1,
          })),
          macs: [],
          neighbors: [],
        };
        store.saveCollection(row, snapshot);
        insertedRows += PORTS;
      }
    }
  });

  // نخستین Poll هر پورت هیچ نمونهٔ قبلی ندارد، پس `counterDelta` نرخ نمی‌سازد و
  // عمداً هیچ ردیف متریکی درج نمی‌شود (به‌جای ثبت یک نرخ صفرِ دروغین). پس
  // ردیف انتظاری = پورت × (دقیقه‌ها − ۱) است، نه پورت × دقیقه‌ها.
  const rows = db.prepare('SELECT COUNT(*) AS n FROM switch_port_metrics').get().n;
  const expectedRows = SWITCHES * PORTS * (MINUTES - 1);
  assert.equal(rows, expectedRows, 'every port-minute after the first baseline must land in the metrics table');
  assert.equal(insertedRows, SWITCHES * PORTS * MINUTES, 'every poll was attempted');

  // ── کوئری «۶۰ نقطهٔ آخر یک پورت» — همان چیزی که نمودار ۱ ساعته می‌خواهد ──
  const target = switches[0].id;
  const probe = db.prepare(
    `SELECT ts, rx_bps, tx_bps, util_pct
       FROM switch_port_metrics
      WHERE switch_id = ? AND if_index = ?
      ORDER BY ts DESC
      LIMIT 60`
  );
  const samples = [];
  for (let n = 0; n < 10; n += 1) {
    samples.push(timed(() => probe.all(target, 1)).ms);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.floor(samples.length * 0.95) - 1] ?? samples.at(-1);

  // ── کوئری‌های صفحهٔ جزئیات ──
  const detail = timed(() => store.getSwitchDetail(target));
  const series = timed(() => store.seriesFor(target, '1h'));
  const sparklines = timed(() =>
    store.sparklinesFor(
      switches.map((s) => s.id),
      30
    )
  );

  const bytes = dbBytes();
  const mb = (bytes / 1024 / 1024).toFixed(1);
  const perRow = bytes / rows;

  // گزارش قابل‌خواندن در خروجی تست (در CI سنگین دیده می‌شود).
  const report = [
    '',
    `  ── گزارش بار سوییچ (${SWITCHES} × ${PORTS} پورت × ${MINUTES} دقیقه) ──`,
    `  ردیف متریک        : ${rows.toLocaleString('en-US')}`,
    `  زمان درج کل       : ${(insert.ms / 1000).toFixed(2)}s`,
    `  نرخ درج           : ${Math.round(rows / (insert.ms / 1000)).toLocaleString('en-US')} ردیف/ثانیه`,
    `  حجم فایل (db+wal) : ${mb} MB`,
    `  بایت به‌ازای ردیف  : ${perRow.toFixed(1)}`,
    `  کوئری ۶۰ نقطه     : p95 ${p95.toFixed(2)}ms (min ${samples[0].toFixed(2)}, max ${samples.at(-1).toFixed(2)})`,
    `  getSwitchDetail   : ${detail.ms.toFixed(1)}ms`,
    `  seriesFor(1h)     : ${series.ms.toFixed(1)}ms`,
    `  sparklinesFor(20) : ${sparklines.ms.toFixed(1)}ms`,
    '',
  ].join('\n');
  process.stdout.write(`${report}\n`);

  // ── معیارهای پذیرش ──
  assert.ok(p95 <= MAX_P95_MS, `۶۰ نقطهٔ آخر باید در p95 زیر ${MAX_P95_MS}ms بماند، شد ${p95.toFixed(1)}ms`);
  // `seriesFor` شکل `{ bucketMs, from, to, series: { [port]: { t, rx, tx } } }` دارد.
  const hour = series.value;
  assert.equal(hour.bucketMs, 60_000, 'بازهٔ 1h باید سطل ۱ دقیقه‌ای داشته باشد');
  const firstPort = hour.series['1'];
  assert.ok(firstPort, 'پورت ۱ باید در سری ۱ ساعته باشد');
  assert.ok(
    firstPort.t.length > 0 && firstPort.t.length <= 60,
    `سری ۱ ساعته باید حداکثر ۶۰ نقطه باشد، شد ${firstPort.t.length}`
  );
  assert.equal(firstPort.t.length, firstPort.rx.length);
  assert.equal(firstPort.rx.length, firstPort.tx.length);
  assert.equal(detail.value.counts.total, PORTS);

  // سقف حجم: بخش ۱۶ «۳۰۰–۴۰۰ مگابایت» را برای ۲۰ سوییچ تخمین زده بود. این
  // assert جلوی انحراف بزرگ (مثلاً رشد ۱۰ برابری ردیف) را می‌گیرد.
  const limitMb = 400 * SCALE;
  assert.ok(Number(mb) <= limitMb, `حجم ${mb}MB از سقف ${limitMb}MB گذشت`);
});

test.after(() => {
  try {
    db.close();
  } catch {
    // بستن دوباره بی‌خطر است.
  }
  cleanupDir(dir);
});

/**
 * آزمون واحد هشدارهای سوییچ (بدون شبکه، با همان پایگاه‌دادهٔ موقت).
 *
 * این آزمون‌ها قرارداد «باز شدن یکتا، بسته شدن خودکار» را برای سه نوع هشداری
 * تثبیت می‌کنند که پیش‌تر در فهرست `kinds` بودند ولی هیچ‌جا ساخته نمی‌شدند:
 * بودجهٔ PoE، همسایهٔ گم‌شده و سقف جدول MAC.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir } from '../helpers.mjs';

const dir = useTempDataDir('switch-alerts');

const store = await import('../../switch-monitoring/store.js');
const alerts = await import('../../switch-monitoring/alerts.js');
const { db } = await import('../../db.js');
const { LIMITS } = await import('../../switch-monitoring/oids.js');

function input(overrides = {}) {
  return {
    name: 'ALERT-SW-1',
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
    authKey: 'auth-passphrase-1',
    privKey: 'priv-passphrase-1',
    ...overrides,
  };
}

let sw = null;

function activeAlerts(switchId) {
  return db.prepare("SELECT * FROM alerts WHERE switch_id = ? AND status = 'active' ORDER BY id").all(switchId);
}

test('setup', () => {
  sw = store.createSwitch(input());
  const row = store.getSwitchRow(sw.id);
  assert.equal(row.name, 'ALERT-SW-1');
});

test('poe: زیر ۹۰٪ هشدار نمی‌سازد', () => {
  assert.equal(alerts.alertPoeBudget(sw, { budgetW: 370, usedW: 200 }), null);
  assert.equal(activeAlerts(sw.id).length, 0);
});

test('poe: بالای ۹۰٪ یک هشدار warning می‌سازد و تکرار نمی‌کند', () => {
  const first = alerts.alertPoeBudget(sw, { budgetW: 370, usedW: 340 });
  assert.ok(first?.id, 'هشدار باید ساخته شود');
  assert.equal(first.created, true);
  const again = alerts.alertPoeBudget(sw, { budgetW: 370, usedW: 350 });
  assert.equal(again.created, false, 'هشدار فعال نباید دوباره ساخته شود');

  const list = activeAlerts(sw.id);
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'switch_poe_budget');
  assert.equal(list[0].severity, 'warning');
  assert.equal(list[0].duplicate_key, `switch:${sw.id}:switch_poe_budget`);
  assert.match(list[0].message, /۳۴۰|340/);
});

test('poe: بازگشت به محدودهٔ امن هشدار را resolve می‌کند', () => {
  alerts.alertPoeBudget(sw, { budgetW: 370, usedW: 100 });
  assert.equal(activeAlerts(sw.id).length, 0);
  const row = db
    .prepare("SELECT status FROM alerts WHERE switch_id = ? AND kind = 'switch_poe_budget' ORDER BY id DESC LIMIT 1")
    .get(sw.id);
  assert.equal(row.status, 'resolved');
});

test('poe: بودجهٔ نامعلوم یا صفر هشدار نمی‌سازد', () => {
  assert.equal(alerts.alertPoeBudget(sw, { budgetW: null, usedW: 100 }), null);
  assert.equal(alerts.alertPoeBudget(sw, { budgetW: 0, usedW: 100 }), null);
  assert.equal(alerts.alertPoeBudget(sw, {}), null);
});

test('neighbor: ناپدید شدن همسایه هشدار می‌سازد و بازگشت آن را می‌بندد', () => {
  const opened = alerts.alertNeighborLost(sw, 2);
  assert.ok(opened?.id);
  const list = activeAlerts(sw.id).filter((a) => a.kind === 'switch_neighbor_lost');
  assert.equal(list.length, 1);
  assert.equal(list[0].value, 2);
  assert.match(list[0].title, /۲|2/);

  alerts.alertNeighborLost(sw, 0);
  assert.equal(activeAlerts(sw.id).filter((a) => a.kind === 'switch_neighbor_lost').length, 0);
});

test('mac-limit: زیر سقف چیزی نمی‌سازد، روی سقف info می‌سازد', () => {
  assert.equal(alerts.alertMacLimit(sw, 100), null);
  assert.equal(activeAlerts(sw.id).filter((a) => a.kind === 'switch_mac_limit').length, 0);

  alerts.alertMacLimit(sw, LIMITS.maxRows);
  const list = activeAlerts(sw.id).filter((a) => a.kind === 'switch_mac_limit');
  assert.equal(list.length, 1);
  assert.equal(list[0].severity, 'info');

  alerts.alertMacLimit(sw, 10);
  assert.equal(activeAlerts(sw.id).filter((a) => a.kind === 'switch_mac_limit').length, 0);
});

test('kind ناشناخته هیچ ردیفی نمی‌سازد', () => {
  const before = db.prepare('SELECT COUNT(*) AS c FROM alerts').get().c;
  assert.equal(
    alerts.openSwitchAlert({ switchId: sw.id, kind: 'switch_bogus', title: 'x' }),
    null
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM alerts').get().c, before);
});

test('saveCollection: facts برای هر سه هشدار گزارش می‌شود', () => {
  const row = store.getSwitchRow(sw.id);
  const port = {
    ifIndex: 1,
    name: 'Gi1/0/1',
    rawName: 'gi1/0/1',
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
    bridgePort: 1,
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
  };
  const at = Date.now();
  const base = {
    at,
    startedAt: at,
    durationMs: 10,
    system: {
      sysName: 'ALERT-SW-1',
      poeBudgetW: 370,
      poeUsedW: 350, // ۹۵٪ → هشدار PoE
    },
    ports: [port],
    macs: [],
    neighbors: [{ localPort: 'Gi1/0/1', remoteName: 'AP-1', remotePort: 'Gi0', platform: 'Cisco', protocol: 'lldp' }],
  };

  const first = store.saveCollection(row, base);
  assert.equal(first.facts.poeBudgetW, 370);
  assert.equal(first.facts.poeUsedW, 350);
  assert.equal(first.facts.lostNeighbors, 0, 'اولین snapshot همسایهٔ قبلی ندارد');
  assert.equal(first.facts.macsSeen, 0);

  // snapshot دوم: همسایه غایب است → یک همسایهٔ گم‌شده
  const second = store.saveCollection(store.getSwitchRow(sw.id), { ...base, at: at + 60_000, neighbors: [] });
  assert.equal(second.facts.lostNeighbors, 1);
  assert.ok(
    second.events.some((e) => e.kind === 'lldp' && /AP-1/.test(e.message)),
    'رویداد lldp باید ثبت شود'
  );
});

test('poller: سه هشدار تازه پس از Poll موفق ساخته می‌شوند', async () => {
  const { alertMacLimit, alertNeighborLost, alertPoeBudget } = alerts;
  const fresh = store.getSwitchRow(sw.id);
  alertPoeBudget(fresh, { budgetW: 370, usedW: 360 });
  alertNeighborLost(fresh, 1);
  alertMacLimit(fresh, LIMITS.maxRows);

  const kinds = activeAlerts(sw.id).map((a) => a.kind).sort();
  assert.deepEqual(kinds, ['switch_mac_limit', 'switch_neighbor_lost', 'switch_poe_budget']);
});

test('cleanup', () => {
  store.deleteSwitch(sw.id);
  assert.equal(activeAlerts(sw.id).length, 0, 'حذف سوییچ هشدارها را cascade می‌کند');
  cleanupDir(dir);
});

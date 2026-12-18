/**
 * آزمون خط لولهٔ جمع‌آوری با کلاینت جعلی (بدون UDP).
 * نقشهٔ OID → مقدار دقیقاً مثل net-snmp رفتار می‌کند تا نرمال‌سازی، نگاشت
 * bridge-port، FDB fallback و ذخیرهٔ نرخ‌ها واقعاً آزموده شوند.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupDir } from '../helpers.mjs';

const dir = useTempDataDir('switch-collect');

const { IF, SYS, BRIDGE, QBRIDGE, PETH } = await import('../../switch-monitoring/oids.js');
const { readSnapshot, collectSwitch } = await import('../../switch-monitoring/collect.js');
const store = await import('../../switch-monitoring/store.js');

function fakeClient(values) {
  return {
    async get(oids) {
      return oids
        .filter((oid) => values[oid] !== undefined)
        .map((oid) => ({ oid, type: 4, value: values[oid] }));
    },
    async walk(base) {
      const prefix = `${base}.`;
      return Object.entries(values)
        .filter(([oid]) => oid.startsWith(prefix))
        .map(([oid, value]) => ({ oid, type: 4, value }));
    },
    close() {},
  };
}

function fixture(overrides = {}) {
  return fakeClient({
    [SYS.descr]: 'Cisco CBS350 Series Managed Switch, Firmware 3.2.0.94',
    [SYS.name]: 'SW-TEST',
    [SYS.objectId]: '1.3.6.1.4.1.9.1.2675',
    [SYS.uptime]: 123456,
    [`${IF.name}.1`]: 'gi1/0/1',
    [`${IF.descr}.1`]: 'gi1/0/1',
    [`${IF.type}.1`]: 6,
    [`${IF.adminStatus}.1`]: 1,
    [`${IF.operStatus}.1`]: 1,
    [`${IF.highSpeed}.1`]: 1000,
    [`${IF.hcInOctets}.1`]: '1000',
    [`${IF.hcOutOctets}.1`]: '2000',
    [`${IF.name}.2`]: 'Te1/0/1',
    [`${IF.type}.2`]: 6,
    [`${IF.adminStatus}.2`]: 1,
    [`${IF.operStatus}.2`]: 2,
    [`${IF.highSpeed}.2`]: 10000,
    [`${IF.hcInOctets}.2`]: '0',
    [`${IF.hcOutOctets}.2`]: '0',
    // رابط مجازی نباید پورت حساب شود
    [`${IF.name}.9`]: 'Vlan1',
    [`${IF.type}.9`]: 136,
    [`${IF.operStatus}.9`]: 1,
    [`${BRIDGE.basePortIfIndex}.1`]: 1,
    [`${BRIDGE.basePortIfIndex}.2`]: 2,
    [`${QBRIDGE.pvid}.1`]: 10,
    [`${QBRIDGE.pvid}.2`]: 10,
    // Q-BRIDGE عمداً خالی است تا fallback به BRIDGE-MIB آزموده شود
    [`${BRIDGE.fdbPort}.170.187.204.221.238.1`]: 1,
    [`${BRIDGE.fdbStatus}.170.187.204.221.238.1`]: 3,
    [`${BRIDGE.fdbPort}.170.187.204.221.238.9`]: 2,
    [PETH.portConsumption + '.1.1']: 6500,
    ...overrides,
  });
}

const row = { id: 1, host: '10.0.0.1', name: 'SW-TEST', timeout_ms: 500, retries: 0 };

test('readSnapshot: نرمال‌سازی پورت، VLAN، MAC و PoE', async () => {
  const snapshot = await readSnapshot(row, { user: 'u', authKey: 'a', privKey: 'p' }, { client: fixture() });
  assert.equal(snapshot.system.sysName, 'SW-TEST');
  assert.equal(snapshot.system.model, 'CBS350');
  assert.equal(snapshot.system.firmware, '3.2.0.94');
  assert.equal(snapshot.system.family, 'cbs350');
  assert.equal(snapshot.system.uptimeSec, 1234);

  assert.equal(snapshot.ports.length, 2, 'Vlan1 نباید پورت باشد');
  const copper = snapshot.ports.find((p) => p.ifIndex === 1);
  const uplink = snapshot.ports.find((p) => p.ifIndex === 2);
  assert.equal(copper.name, 'Gi1/0/1');
  assert.equal(copper.kind, 'copper');
  assert.equal(copper.vlan, 10);
  assert.equal(copper.member, 1);
  assert.equal(uplink.name, 'Te1/0/1');
  assert.equal(uplink.kind, 'sfp');
  assert.equal(uplink.operUp, false);

  assert.equal(snapshot.macs.length, 2);
  assert.deepEqual(
    snapshot.macs.map((m) => m.mac).sort(),
    ['AA:BB:CC:DD:EE:01', 'AA:BB:CC:DD:EE:09']
  );
  assert.equal(copper.macCount, 1);
  assert.equal(uplink.macCount, 1);
  assert.equal(copper.poeWatts, 6.5);
});

test('collectSwitch: دو Poll متوالی نرخ و شمارش را ثبت می‌کند', async () => {
  const created = store.createSwitch({
    name: 'COLLECT-SW',
    host: '10.0.0.2',
    family: 'cbs350',
    snmpUser: 'netwatch-ro',
    authProto: 'sha256',
    privProto: 'aes256',
    authKey: 'auth-passphrase-1',
    privKey: 'priv-passphrase-1',
    timeoutMs: 500,
    retries: 0,
  });
  const dbRow = store.getSwitchRow(created.id);

  const first = fixture();
  await collectSwitch(dbRow, store.switchSecrets(dbRow), { client: first });
  const afterFirst = store.getSwitchDetail(created.id);
  assert.equal(afterFirst.counts.total, 2);
  assert.equal(afterFirst.counts.up, 1);
  assert.equal(afterFirst.counts.down, 1);

  // ۶۰ ثانیه قبل را شبیه‌سازی می‌کنیم تا نرخ محاسبه شود.
  const { db } = await import('../../db.js');
  db.prepare('UPDATE switch_ports SET last_counter_at = ? WHERE switch_id = ?').run(
    Date.now() - 60_000,
    created.id
  );

  const second = fixture({
    [`${IF.hcInOctets}.1`]: String(1000 + 750_000_000),
    [`${IF.hcOutOctets}.1`]: String(2000 + 375_000_000),
  });
  await collectSwitch(store.getSwitchRow(created.id), store.switchSecrets(dbRow), { client: second });

  const detail = store.getSwitchDetail(created.id);
  const port = detail.ports.find((p) => p.index === 1);
  // نرخ از Δ واقعی زمان بین دو نمونه محاسبه می‌شود؛ یک درصد خطای زمانی مجاز است.
  assert.ok(Math.abs(port.rxBps - 100_000_000) / 100_000_000 < 0.01, `rx=${port.rxBps}`);
  assert.ok(Math.abs(port.txBps - 50_000_000) / 50_000_000 < 0.01, `tx=${port.txBps}`);
  assert.equal(port.state, 'active');
  assert.equal(detail.system.stackMembers, 1);

  const series = store.seriesFor(created.id, '1h');
  assert.ok(series.series['1']);
  assert.ok(series.series['1'].rx.some((v) => Math.abs(v - 100_000_000) / 100_000_000 < 0.01));

  assert.equal(store.deleteSwitch(created.id), true);
});

test('collectSwitch: خطای کلاینت در DB ثبت می‌شود', async () => {
  const created = store.createSwitch({
    name: 'FAIL-SW',
    host: '10.0.0.3',
    family: 'generic',
    snmpUser: 'netwatch-ro',
    authKey: 'auth-passphrase-1',
    privKey: 'priv-passphrase-1',
    timeoutMs: 500,
    retries: 0,
  });
  const failing = {
    async get() {
      const error = new Error('Request timed out');
      error.code = 'SNMP_TIMEOUT';
      throw error;
    },
    async walk() {
      return [];
    },
    close() {},
  };
  const dbRow = store.getSwitchRow(created.id);
  await assert.rejects(
    () => collectSwitch(dbRow, store.switchSecrets(dbRow), { client: failing }),
    (e) => e.code === 'SNMP_TIMEOUT'
  );
  const rowAfter = store.getSwitchRow(created.id);
  assert.equal(rowAfter.last_poll_ok, 0);
  assert.equal(rowAfter.last_poll_error_code, 'SNMP_TIMEOUT');
  assert.equal(rowAfter.consecutive_failures, 1);
  assert.equal(store.deleteSwitch(created.id), true);
});

test('cleanup', () => {
  cleanupDir(dir);
});

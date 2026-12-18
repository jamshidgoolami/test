/**
 * آزمون سیم‌کشی واقعی SNMPv3 (authPriv) روی UDP/loopback.
 *
 * یک Agent واقعی net-snmp با کاربر authPriv ساخته می‌شود و کلاینت محصول از
 * همان مسیر واقعی (discovery + USM + GET/SUBTree) می‌خواند. این آزمون چیزهایی
 * را پوشش می‌دهد که کلاینت جعلی نمی‌تواند: engine discovery، پنجرهٔ زمانی،
 * امضای پیام، رمزنگاری، walk و نوع Buffer برای Counter64.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import netSnmp from 'net-snmp';
import { useTempDataDir, cleanupDir } from '../helpers.mjs';

const dir = useTempDataDir('switch-snmp-e2e');
const { createClient } = await import('../../switch-monitoring/snmp.js');
const { readSnapshot, collectSwitch } = await import('../../switch-monitoring/collect.js');
const store = await import('../../switch-monitoring/store.js');
const { db } = await import('../../db.js');

const USER = 'netwatch-ro';
const AUTH_KEY = 'auth-passphrase-1';
const PRIV_KEY = 'priv-passphrase-1';
const PORT = 39161 + Math.floor(Math.random() * 200);

const secrets = { user: USER, authProtocol: 'sha256', authKey: AUTH_KEY, privProtocol: 'aes256', privKey: PRIV_KEY };
const row = { id: 1, host: '127.0.0.1', name: 'SW-E2E', timeout_ms: 2000, retries: 1 };

const c64 = (value) => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(value));
  return buffer;
};

function loadIfEntryProvider() {
  const mibDir = path.join(process.cwd(), 'node_modules/net-snmp/lib/mibs');
  const moduleStore = netSnmp.createModuleStore();
  for (const file of ['SNMPv2-SMI.mib', 'SNMPv2-TC.mib', 'SNMPv2-CONF.mib', 'IANAifType-MIB.mib', 'IF-MIB.mib']) {
    moduleStore.loadFromFile(path.join(mibDir, file));
  }
  return moduleStore.getProvidersForModule('IF-MIB').find((p) => p.name === 'ifEntry');
}

function startAgent() {
  const agent = netSnmp.createAgent(
    {
      port: PORT,
      address: '127.0.0.1',
      accessControlModelType: netSnmp.AccessControlModelType.Simple,
      engineID: '0x8000B98380A1B2C3D4E5F607',
    },
    (error) => {
      if (error) throw error;
    }
  );

  const authorizer = agent.getAuthorizer();
  authorizer.addUser({
    name: USER,
    level: netSnmp.SecurityLevel.authPriv,
    authProtocol: netSnmp.AuthProtocols.sha256,
    authKey: AUTH_KEY,
    privProtocol: netSnmp.PrivProtocols.aes256b,
    privKey: PRIV_KEY,
  });
  authorizer.getAccessControlModel().setUserAccess(USER, netSnmp.AccessLevel.ReadOnly);

  const mib = agent.getMib();
  for (const scalar of [
    { name: 'sysDescr', oid: '1.3.6.1.2.1.1.1', scalarType: netSnmp.ObjectType.OctetString },
    { name: 'sysName', oid: '1.3.6.1.2.1.1.5', scalarType: netSnmp.ObjectType.OctetString },
    { name: 'sysUpTime', oid: '1.3.6.1.2.1.1.3', scalarType: netSnmp.ObjectType.TimeTicks },
  ]) {
    agent.registerProvider({ ...scalar, type: netSnmp.MibProviderType.Scalar, maxAccess: netSnmp.MaxAccess['read-only'] });
  }

  agent.registerProvider(loadIfEntryProvider());
  mib.setScalarValue('sysDescr', 'Cisco CBS350 Series Managed Switch, Firmware 3.2.0.94');
  mib.setScalarValue('sysName', 'SW-E2E');
  mib.setScalarValue('sysUpTime', 432100);

  const ifPhysAddress = '';
  // ستون‌های ifEntry به ترتیب MIB؛ فقط ستون‌های لازم مقدار دارند.
  mib.addTableRow('ifEntry', [1, 'gi1/0/1', 6, 1500, 1_000_000_000, ifPhysAddress, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '0.0']);
  mib.addTableRow('ifEntry', [2, 'Te1/0/1', 6, 1500, 1_000_000_000, ifPhysAddress, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '0.0']);
  mib.addTableRow('ifEntry', [9, 'Vlan99', 136, 1500, 0, ifPhysAddress, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '0.0']);

  // ifXTable واقعی net-snmp برای ifIndex به‌صورت AUGMENTS ایندکس نمی‌شود؛ برای
  // آزمون، ستون ایندکس عددی (not-accessible) و ستون‌های شمارنده ثبت می‌شوند.
  agent.registerProvider({
    name: 'ifXTable',
    type: netSnmp.MibProviderType.Table,
    oid: '1.3.6.1.2.1.31.1.1.1',
    maxAccess: netSnmp.MaxAccess['not-accessible'],
    tableColumns: [
      { number: 1, name: 'ifIndex', type: netSnmp.ObjectType.Integer, maxAccess: netSnmp.MaxAccess['not-accessible'] },
      { number: 6, name: 'ifHCInOctets', type: netSnmp.ObjectType.Counter64, maxAccess: netSnmp.MaxAccess['read-only'] },
      { number: 10, name: 'ifHCOutOctets', type: netSnmp.ObjectType.Counter64, maxAccess: netSnmp.MaxAccess['read-only'] },
      { number: 15, name: 'ifHighSpeed', type: netSnmp.ObjectType.Gauge32, maxAccess: netSnmp.MaxAccess['read-only'] },
    ],
    tableIndex: [{ columnName: 'ifIndex' }],
  });
  mib.addTableRow('ifXTable', [1, c64(1000), c64(2000), 1000]);
  mib.addTableRow('ifXTable', [2, c64(0), c64(0), 10000]);

  return { agent, mib };
}

const { agent, mib } = startAgent();
const client = createClient('127.0.0.1', secrets, { port: PORT, timeoutMs: 2000, retries: 1 });

after(async () => {
  client.close();
  await new Promise((resolve) => agent.close(resolve));
  cleanupDir(dir);
});

test('readSnapshot: GET/SUBTree واقعی با USM authPriv', async () => {
  await new Promise((resolve) => setTimeout(resolve, 250));

  const snapshot = await readSnapshot(row, secrets, { client });
  assert.equal(snapshot.system.sysName, 'SW-E2E');
  assert.equal(snapshot.system.model, 'CBS350');
  assert.equal(snapshot.system.firmware, '3.2.0.94');
  assert.equal(snapshot.system.family, 'cbs350');
  assert.equal(snapshot.system.uptimeSec, 4321, 'TimeTicks باید به ثانیه تبدیل شود');

  assert.deepEqual(
    snapshot.ports.map((p) => p.name),
    ['Gi1/0/1', 'Te1/0/1'],
    'Vlan99 نباید پورت فیزیکی باشد'
  );
  const copper = snapshot.ports.find((p) => p.name === 'Gi1/0/1');
  assert.equal(copper.rxOctets, '1000', 'Counter64 Buffer باید به رشتهٔ اعشاری تبدیل شود');
  assert.equal(copper.txOctets, '2000');
  assert.equal(copper.speedMbps, 1000);
});

test('collectSwitch: نرخ واقعی پس از افزایش Counter64 سوییچ', async () => {
  const created = store.createSwitch({
    name: 'E2E-SW',
    host: '127.0.0.1',
    family: 'cbs350',
    snmpUser: USER,
    authProto: 'sha256',
    privProto: 'aes256',
    authKey: AUTH_KEY,
    privKey: PRIV_KEY,
    timeoutMs: 2000,
    retries: 0,
  });
  const secretsRow = () => store.switchSecrets(store.getSwitchRow(created.id));

  await collectSwitch(store.getSwitchRow(created.id), secretsRow(), { client });
  const first = store.getSwitchDetail(created.id);
  assert.equal(first.system.sysName, 'SW-E2E');
  assert.equal(first.counts.total, 2);
  assert.equal(first.counts.up, 1);
  assert.equal(first.counts.down, 1);

  // شمارنده‌ها را جلو می‌بریم و ۶۰ ثانیه قبل را شبیه‌سازی می‌کنیم.
  mib.setTableSingleCell('ifXTable', 6, [1], c64(1000 + 750_000_000));
  mib.setTableSingleCell('ifXTable', 10, [1], c64(2000 + 375_000_000));
  db.prepare('UPDATE switch_ports SET last_counter_at = ? WHERE switch_id = ?').run(Date.now() - 60_000, created.id);

  await collectSwitch(store.getSwitchRow(created.id), secretsRow(), { client });
  const port = store.getSwitchDetail(created.id).ports.find((p) => p.index === 1);
  assert.ok(port.rxBps > 90_000_000 && port.rxBps < 110_000_000, `rxBps=${port.rxBps}`);
  assert.ok(port.txBps > 45_000_000 && port.txBps < 55_000_000, `txBps=${port.txBps}`);

  const poll = store.pollsFor(created.id, 5)[0];
  assert.equal(poll.ok, true);
  assert.equal(store.deleteSwitch(created.id), true);
});

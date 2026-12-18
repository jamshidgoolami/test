/**
 * آزمون واحد نرمال‌سازی نام/نوع پورت و پارس sysDescr.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  familyOf,
  isPhysicalPort,
  normalizePortName,
  parseSysDescr,
  portKindOf,
  speedFromHighSpeed,
  stackMemberOf,
} from '../../switch-monitoring/normalize.js';

test('normalizePortName: دو خانوادهٔ سیسکو به یک شکل نمایشی می‌رسند', () => {
  const cases = [
    ['gi1/0/1', 'Gi1/0/1'],
    ['Gi1/0/24', 'Gi1/0/24'],
    ['GigabitEthernet1/0/1', 'Gi1/0/1'],
    ['GigabitEthernet2/0/48', 'Gi2/0/48'],
    ['TenGigabitEthernet1/1/1', 'Te1/1/1'],
    ['tengigabitethernet1/0/2', 'Te1/0/2'],
    ['Fa0/1', 'Fa0/1'],
    ['FastEthernet0/1', 'Fa0/1'],
    ['Port-Channel1', 'Po1'],
  ];
  for (const [raw, expected] of cases) assert.equal(normalizePortName(raw), expected, raw);
});

test('normalizePortName: الگوی ناشناخته دست‌نخورده می‌ماند', () => {
  assert.equal(normalizePortName('Ethernet1/1'), 'Ethernet1/1');
  assert.equal(normalizePortName('  Gi1/0/1  '), 'Gi1/0/1');
  assert.equal(normalizePortName(''), '');
  assert.equal(normalizePortName(null), '');
});

test('stackMemberOf: شمارهٔ عضو استک از نام پورت', () => {
  assert.equal(stackMemberOf('Gi1/0/1'), 1);
  assert.equal(stackMemberOf('Gi4/0/48'), 4);
  assert.equal(stackMemberOf('Te2/1/1'), 2);
  assert.equal(stackMemberOf('weird'), 1);
  assert.equal(stackMemberOf('Gi9/0/1'), 1, 'بیش از ۸ عضو غیرمعتبر است');
});

test('portKindOf: uplink از سرعت/نام تشخیص داده می‌شود، نه از ifType', () => {
  assert.equal(portKindOf({ name: 'Gi1/0/1', speedMbps: 1000 }), 'copper');
  assert.equal(portKindOf({ name: 'Te1/1/1', speedMbps: null }), 'sfp');
  assert.equal(portKindOf({ name: 'GigabitEthernet1/0/24', speedMbps: 10000 }), 'sfp');
  assert.equal(portKindOf({ name: 'gi1/0/49', speedMbps: null }), 'copper');
});

test('isPhysicalPort: پورت‌های مجازی و مدیریتی حذف می‌شوند', () => {
  assert.equal(isPhysicalPort({ ifType: 6, name: 'Gi1/0/1' }), true);
  assert.equal(isPhysicalPort({ ifType: 117, name: 'Gi1/0/49' }), true);
  assert.equal(isPhysicalPort({ ifType: 24, name: 'Vlan1' }), false);
  assert.equal(isPhysicalPort({ ifType: 136, name: 'Loopback0' }), false);
  assert.equal(isPhysicalPort({ ifType: 6, name: 'mgmt0' }), false);
  assert.equal(isPhysicalPort({ ifType: 1, name: 'Gi1/0/1' }), true, 'ifType غیراستاندارد با نام معتبر پذیرفته می‌شود');
  assert.equal(isPhysicalPort({ ifType: 1, name: 'something' }), false);
});

test('parseSysDescr + familyOf: Catalyst و CBS350', () => {
  const ios = parseSysDescr(
    'Cisco IOS Software, C9200 Software (C9200-UNIVERSALK9-M), Version 17.09.04a, RELEASE SOFTWARE (fc2)'
  );
  assert.equal(ios.model, 'C9200');
  assert.equal(ios.firmware, '17.09.04a');
  assert.equal(familyOf({ model: ios.model, descr: 'Cisco IOS Software' }), 'catalyst9200');

  const cbs = parseSysDescr('Cisco CBS350 Series Managed Switch, Firmware 3.2.0.94');
  assert.equal(cbs.model, 'CBS350');
  assert.equal(cbs.firmware, '3.2.0.94');
  assert.equal(familyOf({ model: cbs.model, descr: '' }), 'cbs350');

  const unknown = parseSysDescr('');
  assert.deepEqual(unknown, { model: '', firmware: '', hardware: '' });
  assert.equal(familyOf({}), 'generic');
});

test('speedFromHighSpeed: مقدار نامعتبر → null', () => {
  assert.equal(speedFromHighSpeed(1000), 1000);
  assert.equal(speedFromHighSpeed('10000'), 10000);
  assert.equal(speedFromHighSpeed(0), null);
  assert.equal(speedFromHighSpeed(undefined), null);
});

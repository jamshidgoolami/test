import test from 'node:test';
import assert from 'node:assert/strict';

const { assertAuthPriv, authProtocolOf, privProtocolOf, mapSnmpError, createClient, SnmpError } = await import(
  '../../switch-monitoring/snmp.js'
);

const ok = {
  user: 'netwatch-ro',
  authProto: 'sha256',
  authKey: 'auth-passphrase-1',
  privProto: 'aes256',
  privKey: 'priv-passphrase-1',
};

test('assertAuthPriv قرارداد authPriv را الزامی می‌کند', () => {
  assert.doesNotThrow(() => assertAuthPriv(ok));
  assert.throws(() => assertAuthPriv({ ...ok, user: '' }), (e) => e.code === 'SNMP_AUTH');
  assert.throws(() => assertAuthPriv({ ...ok, privKey: '' }), (e) => e.code === 'SNMP_AUTH');
  assert.throws(() => assertAuthPriv({ ...ok, authKey: '' }), (e) => e.code === 'SNMP_AUTH');
  assert.throws(() => assertAuthPriv({ ...ok, authProto: 'v2c' }), (e) => e.code === 'SNMP_AUTH');
  assert.throws(() => assertAuthPriv({ ...ok, privProto: 'none' }), (e) => e.code === 'SNMP_AUTH');
});

test('نگاشت پروتکل‌ها همهٔ مقادیر مجاز را می‌شناسد', () => {
  for (const proto of ['md5', 'sha', 'sha224', 'sha256', 'sha384', 'sha512']) {
    assert.ok(authProtocolOf(proto), proto);
  }
  for (const proto of ['des', 'aes', 'aes256', 'aes256r']) {
    assert.ok(privProtocolOf(proto), proto);
  }
  assert.equal(authProtocolOf('nope'), null);
  assert.equal(privProtocolOf('nope'), null);
});

test('mapSnmpError خطاهای خام را به کد قرارداد تبدیل می‌کند', () => {
  assert.equal(mapSnmpError(new Error('Request timed out')).code, 'SNMP_TIMEOUT');
  assert.equal(mapSnmpError(new Error('Unknown user name')).code, 'SNMP_AUTH');
  assert.equal(mapSnmpError(new Error('not in time window')).code, 'SNMP_AUTH');
  assert.equal(mapSnmpError(new Error('Response too big')).code, 'SNMP_TOO_BIG');
  assert.equal(mapSnmpError(new Error('No Such Instance')).code, 'SNMP_NOT_SUPPORTED');
  assert.equal(mapSnmpError(new Error('getaddrinfo ENOTFOUND')).code, 'SNMP_ADDRESS');
  assert.equal(mapSnmpError(new Error('weird failure')).code, 'SNMP_STATUS');
  const own = new SnmpError('SNMP_PARSE', 'x');
  assert.equal(mapSnmpError(own), own);
});

test('createClient پیش از بازکردن سوکت اعتبارنامه را رد می‌کند', () => {
  assert.throws(
    () => createClient('127.0.0.1', { ...ok, privKey: '', authKey: '' }),
    (e) => e.code === 'SNMP_AUTH'
  );
});

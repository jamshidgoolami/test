/**
 * NetWatch — ساخت CA محلی و گواهی سرور بدون OpenSSL
 * ----------------------------------------------------------------
 * همه‌چیز با crypto داخلی Node و کتابخانهٔ خالص @peculiar/x509 انجام می‌شود؛
 * نه OpenSSL سیستم لازم است و نه هیچ درخواست اینترنتی. خروجی همان چهار فایل
 * قبلی است:
 *
 *   ca.crt      مرجع صدور محلی (این فایل به کلاینت‌ها داده می‌شود)
 *   ca.key      کلید خصوصی CA (فقط روی سرور، محرمانه)
 *   server.crt  گواهی سرور امضاشده با CA
 *   server.key  کلید خصوصی سرور
 *
 * قواعد:
 *   • CA فقط یک‌بار ساخته می‌شود؛ تمدید گواهی سرور با --force همان CA را
 *     نگه می‌دارد تا اعتماد کلاینت‌ها باطل نشود.
 *   • --new-ca مرجع تازه می‌سازد (کلاینت‌ها باید ca.crt جدید را وارد کنند).
 *   • گواهی سرور حداکثر ۳۹۷ روز اعتبار دارد (سازگاری با مرورگرها).
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto, { webcrypto, X509Certificate as NodeX509Certificate } from 'node:crypto';
import 'reflect-metadata';
import {
  cryptoProvider,
  X509Certificate,
  X509CertificateGenerator,
  BasicConstraintsExtension,
  KeyUsagesExtension,
  ExtendedKeyUsageExtension,
  ExtendedKeyUsage,
  KeyUsageFlags,
  SubjectAlternativeNameExtension,
  SubjectKeyIdentifierExtension,
  AuthorityKeyIdentifierExtension,
} from '@peculiar/x509';

cryptoProvider.set(webcrypto);
const subtle = webcrypto.subtle;
const SIGN_ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const DNS_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

/** نام‌های پیش‌فرض + ورودی‌های کاربر را اعتبارسنجی و یکتا می‌کند. */
export function normalizeNames(hosts = []) {
  const names = [];
  for (const raw of ['localhost', '127.0.0.1', ...hosts]) {
    const host = String(raw ?? '').trim();
    if (!host || names.includes(host)) continue;
    if (net.isIP(host) || DNS_RE.test(host)) names.push(host);
    else {
      const err = new Error(`نام/آدرس نامعتبر: «${host}» (فقط نام دامنه، IPv4 یا IPv6 مجاز است).`);
      err.code = 'INVALID_NAME';
      throw err;
    }
  }
  if (!names.length) throw new Error('حداقل یک نام یا آدرس لازم است.');
  return names;
}

function pem(label, der) {
  const b64 = Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

function pemToDer(text) {
  const m = String(text).match(/-----BEGIN [^-]+-----([\s\S]+?)-----END [^-]+-----/);
  if (!m) throw new Error('فایل PEM نامعتبر است.');
  return Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
}

function randomSerial() {
  const b = crypto.randomBytes(16);
  b[0] = (b[0] & 0x7f) | 0x01;
  return b.toString('hex');
}

async function generateRsaKeyPair(modulusLength) {
  return subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
}

async function exportPrivatePem(keys) {
  return pem('PRIVATE KEY', await subtle.exportKey('pkcs8', keys.privateKey));
}

async function importCaKeys(caCertPem, caKeyPem) {
  const privateKey = await subtle.importKey('pkcs8', pemToDer(caKeyPem), SIGN_ALG, true, ['sign']);
  const spki = pemToDer(caCertPem);
  const cert = new X509Certificate(spki);
  const publicKey = await subtle.importKey('spki', cert.publicKey.rawData, SIGN_ALG, true, ['verify']);
  return { privateKey, publicKey, cert };
}

function sanEntries(names) {
  return names.map((n) => ({ type: net.isIP(n) ? 'ip' : 'dns', value: n }));
}

/**
 * ساخت/تمدید گواهی‌ها.
 * @param {object} options
 * @param {string[]} [options.hosts] نام‌ها و IPهای اضافه (localhost و 127.0.0.1 همیشه هستند)
 * @param {string} options.outDir
 * @param {boolean} [options.force] بازسازی گواهی سرور (CA حفظ می‌شود)
 * @param {boolean} [options.newCa] ساخت CA تازه (خودش force است)
 * @param {number} [options.days] اعتبار گواهی سرور (پیش‌فرض ۳۹۷)
 * @param {number} [options.caDays] اعتبار CA (پیش‌فرض ۳۶۵۰)
 */
export async function generateCertificates({
  hosts = [],
  outDir,
  force = false,
  newCa = false,
  days = 397,
  caDays = 3650,
} = {}) {
  if (!outDir) throw new Error('مسیر خروجی گواهی‌ها مشخص نشده است.');
  const names = normalizeNames(hosts);
  const dir = path.resolve(outDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (name) => path.join(dir, name);
  const existing = ['ca.crt', 'ca.key', 'server.crt', 'server.key'].filter((f) => fs.existsSync(file(f)));
  const rebuild = Boolean(force || newCa);
  if (existing.length && !rebuild) {
    const err = new Error(
      `گواهی‌های قبلی در ${dir} وجود دارد (${existing.join(', ')}). برای تمدید گواهی سرور، دستور را با --force اجرا کنید ` +
        '(CA دست‌نخورده می‌ماند و کلاینت‌ها نیازی به وارد کردن مجدد ca.crt ندارند).'
    );
    err.code = 'CERT_EXISTS';
    throw err;
  }
  const reuseCa = !newCa && fs.existsSync(file('ca.crt')) && fs.existsSync(file('ca.key'));
  const primary = names.find((n) => !net.isIP(n) && n !== 'localhost') || names[0];
  const now = Date.now();
  const notBefore = new Date(now - 5 * 60 * 1000);
  const serverDays = Math.max(1, Math.min(397, Number(days) || 397));
  const caValidityDays = Math.max(1, Number(caDays) || 3650);

  if (existing.length && rebuild) {
    const remove = ['server.crt', 'server.key'];
    if (newCa || !reuseCa) remove.push('ca.crt', 'ca.key');
    for (const f of remove) fs.rmSync(file(f), { force: true });
  }

  let ca;
  let reusedCa = false;
  if (reuseCa) {
    ca = await importCaKeys(fs.readFileSync(file('ca.crt'), 'utf8'), fs.readFileSync(file('ca.key'), 'utf8'));
    reusedCa = true;
  } else {
    const caKeys = await generateRsaKeyPair(4096);
    const ski = await SubjectKeyIdentifierExtension.create(caKeys.publicKey, false, webcrypto);
    const caCert = await X509CertificateGenerator.createSelfSigned({
      serialNumber: randomSerial(),
      name: 'CN=NetWatch Internal CA, O=NetWatch',
      notBefore,
      notAfter: new Date(now + caValidityDays * 86400 * 1000),
      signingAlgorithm: SIGN_ALG,
      keys: caKeys,
      extensions: [
        new BasicConstraintsExtension(true, 0, true),
        new KeyUsagesExtension(KeyUsageFlags.keyCertSign | KeyUsageFlags.cRLSign, true),
        ski,
      ],
    });
    fs.writeFileSync(file('ca.key'), await exportPrivatePem(caKeys), { mode: 0o600 });
    fs.writeFileSync(file('ca.crt'), caCert.toString('pem'), { mode: 0o644 });
    ca = await importCaKeys(fs.readFileSync(file('ca.crt'), 'utf8'), fs.readFileSync(file('ca.key'), 'utf8'));
  }

  const serverKeys = await generateRsaKeyPair(2048);
  const serverSki = await SubjectKeyIdentifierExtension.create(serverKeys.publicKey, false, webcrypto);
  const serverAki = await AuthorityKeyIdentifierExtension.create(ca.cert.publicKey, false, webcrypto);
  const serverCert = await X509CertificateGenerator.create({
    serialNumber: randomSerial(),
    subject: `CN=${primary}`,
    issuer: ca.cert.subject,
    notBefore,
    notAfter: new Date(now + serverDays * 86400 * 1000),
    publicKey: serverKeys.publicKey,
    signingKey: ca.privateKey,
    signingAlgorithm: SIGN_ALG,
    extensions: [
      new BasicConstraintsExtension(false, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature | KeyUsageFlags.keyEncipherment, true),
      new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth], false),
      new SubjectAlternativeNameExtension(sanEntries(names), false),
      serverSki,
      serverAki,
    ],
  });

  const tmp = (name, data, mode) => {
    const target = file(name);
    const temp = `${target}.tmp-${process.pid}`;
    fs.writeFileSync(temp, data, { mode });
    fs.renameSync(temp, target);
    try {
      fs.chmodSync(target, mode);
    } catch {
      /* ویندوز chmod محدود است */
    }
  };
  tmp('server.key', await exportPrivatePem(serverKeys), 0o600);
  tmp('server.crt', serverCert.toString('pem'), 0o644);

  const meta = inspectTlsDir(dir);
  return {
    dir,
    names,
    san: sanEntries(names).map((e) => `${e.type === 'ip' ? 'IP' : 'DNS'}:${e.value}`).join(','),
    primary,
    reusedCa,
    caFingerprint256: meta.caFingerprint256,
    serverFingerprint256: meta.serverFingerprint256,
    serverNotAfter: meta.serverNotAfter,
    caNotAfter: meta.caNotAfter,
    validityDays: serverDays,
  };
}

/**
 * بررسی فایل‌های گواهی یک پوشه با crypto داخلی Node (بدون openssl).
 * @returns {{ok:boolean, errors:string[], names:string[], caFingerprint256:string|null,
 *   serverFingerprint256:string|null, serverNotAfter:string|null, caNotAfter:string|null}}
 */
export function inspectTlsDir(dir) {
  const errors = [];
  const out = {
    ok: false,
    errors,
    names: [],
    caFingerprint256: null,
    serverFingerprint256: null,
    serverNotAfter: null,
    caNotAfter: null,
  };
  try {
    const caX = new NodeX509Certificate(fs.readFileSync(path.join(dir, 'ca.crt')));
    const serverX = new NodeX509Certificate(fs.readFileSync(path.join(dir, 'server.crt')));
    out.caFingerprint256 = caX.fingerprint256;
    out.serverFingerprint256 = serverX.fingerprint256;
    out.serverNotAfter = serverX.validTo;
    out.caNotAfter = caX.validTo;
    if (!caX.ca) errors.push('فایل ca.crt یک مرجع صدور معتبر نیست.');
    if (!serverX.verify(caX.publicKey)) errors.push('امضای گواهی سرور با CA محلی معتبر نیست.');
    if (!serverX.checkIssued(caX)) errors.push('گواهی سرور توسط این CA صادر نشده است.');
    if (Date.parse(serverX.validTo) < Date.now()) errors.push('گواهی سرور منقضی شده است.');
    if (Date.parse(caX.validTo) < Date.now()) errors.push('CA محلی منقضی شده است.');
    const san = serverX.subjectAltName || '';
    out.names = san
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (s.startsWith('DNS:') ? s.slice(4) : s.startsWith('IP Address:') ? s.slice(11) : s));
  } catch (e) {
    errors.push(`خواندن گواهی‌ها ناموفق بود: ${e.message}`);
  }
  out.ok = errors.length === 0;
  return out;
}

/** بررسی اینکه گواهی سرور نام/IP خواسته‌شده را پوشش می‌دهد. */
export function certificateCoversName(certPath, name) {
  const x = new NodeX509Certificate(fs.readFileSync(certPath));
  const value = String(name);
  return Boolean(net.isIP(value) ? x.checkIP(value) : x.checkHost(value, { subject: 'default' }));
}

export default { generateCertificates, inspectTlsDir, normalizeNames, certificateCoversName };

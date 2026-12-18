/**
 * NetWatch — کلاینت SNMPv3 (net-snmp)
 * ----------------------------------------------------------------
 * فقط SNMPv3 با securityLevel=authPriv. v1/v2c حتی به‌عنوان گزینه وجود ندارد.
 * discovery و engine/time با خود net-snmp انجام می‌شود؛ این لایه فقط مهلت
 * زمانی، سقف ردیف و کدهای خطای قرارداد UI را اضافه می‌کند:
 *   SNMP_TIMEOUT · SNMP_AUTH · SNMP_STATUS · SNMP_ADDRESS
 *   SNMP_PARSE · SNMP_TOO_BIG · SNMP_NOT_SUPPORTED
 *
 * هر Poll یک session تازه می‌سازد (کش engine در net-snmp کوتاه‌عمر است)؛
 * failover استک با یک discovery دوباره در اولین خطای احراز/engine پوشش داده
 * می‌شود: session بسته و یک‌بار بازسازی می‌شود.
 */
import snmp from 'net-snmp';
import { LIMITS } from './oids.js';

const AUTH_PROTOCOLS = {
  md5: snmp.AuthProtocols.md5,
  sha: snmp.AuthProtocols.sha,
  sha1: snmp.AuthProtocols.sha,
  sha224: snmp.AuthProtocols.sha224,
  sha256: snmp.AuthProtocols.sha256,
  sha384: snmp.AuthProtocols.sha384,
  sha512: snmp.AuthProtocols.sha512,
};

const PRIV_PROTOCOLS = {
  des: snmp.PrivProtocols.des,
  aes: snmp.PrivProtocols.aes,
  aes128: snmp.PrivProtocols.aes,
  aes256: snmp.PrivProtocols.aes256b,
  aes256b: snmp.PrivProtocols.aes256b,
  aes256r: snmp.PrivProtocols.aes256r,
};

export class SnmpError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = 'SnmpError';
    this.code = code;
    this.details = details;
  }
}

/** پیام خام net-snmp را به کد قرارداد UI تبدیل می‌کند. */
export function mapSnmpError(error) {
  if (error instanceof SnmpError) return error;
  const message = String(error?.message || error || 'SNMP error');
  const text = message.toLowerCase();
  if (/timed?\s*out|timeout|no response|reqwest timed out/.test(text)) {
    return new SnmpError('SNMP_TIMEOUT', 'سوییچ در مهلت تعیین‌شده پاسخ نداد.', { raw: message });
  }
  if (/unknown user|authentication|wrong digest|bad digest|auth.*fail|usmstat/.test(text)) {
    return new SnmpError('SNMP_AUTH', 'احراز هویت SNMPv3 رد شد (کاربر/پروتکل/کلید یا اختلاف ساعت).', {
      raw: message,
    });
  }
  if (/not in time window|unknown engine|engine id/.test(text)) {
    return new SnmpError('SNMP_AUTH', 'پنجرهٔ زمانی USM نامعتبر است؛ ساعت سوییچ و سرور (NTP) را بررسی کنید.', {
      raw: message,
    });
  }
  if (/too big|toobig/.test(text)) {
    return new SnmpError('SNMP_TOO_BIG', 'پاسخ SNMP از حجم مجاز بزرگ‌تر است.', { raw: message });
  }
  if (/no such|not supported|nosuchname|not found/.test(text)) {
    return new SnmpError('SNMP_NOT_SUPPORTED', 'این مدل این OID را ارائه نمی‌کند.', { raw: message });
  }
  if (/getaddrinfo|econnrefused|ehostunreach|enetunreach|invalid.*address/.test(text)) {
    return new SnmpError('SNMP_ADDRESS', 'آدرس سوییچ قابل دسترسی نیست.', { raw: message });
  }
  return new SnmpError('SNMP_STATUS', message, { raw: message });
}

export function authProtocolOf(value) {
  return AUTH_PROTOCOLS[String(value || 'sha256').toLowerCase()] ?? null;
}

export function privProtocolOf(value) {
  return PRIV_PROTOCOLS[String(value || 'aes256').toLowerCase()] ?? null;
}

/** اعتبارسنجی ثابت‌های امنیتی؛ authPriv الزامی است. */
export function assertAuthPriv(secrets = {}) {
  if (!secrets.user) throw new SnmpError('SNMP_AUTH', 'کاربر SNMPv3 تعیین نشده است.');
  if (!secrets.authKey || !secrets.privKey) {
    throw new SnmpError('SNMP_AUTH', 'سطح امنیتی authPriv الزامی است؛ کلید احراز و رمزنگاری لازم است.');
  }
  if (!authProtocolOf(secrets.authProto)) {
    throw new SnmpError('SNMP_AUTH', `پروتکل احراز «${secrets.authProto}» پشتیبانی نمی‌شود.`);
  }
  if (!privProtocolOf(secrets.privProto)) {
    throw new SnmpError('SNMP_AUTH', `پروتکل رمزنگاری «${secrets.privProto}» پشتیبانی نمی‌شود.`);
  }
}

/**
 * کلاینت یک سوییچ. خروجی عمداً کوچک است تا تست‌ها بتوانند آن را جایگزین کنند.
 */
export function createClient(target, secrets, options = {}) {
  assertAuthPriv(secrets);
  const timeout = Math.max(500, Math.min(30000, Number(options.timeoutMs) || 1500));
  const retries = Math.max(0, Math.min(5, Number(options.retries ?? 1)));
  const port = Math.max(1, Math.min(65535, Number(options.port) || 161));

  const user = {
    name: secrets.user,
    level: snmp.SecurityLevel.authPriv,
    authProtocol: authProtocolOf(secrets.authProto),
    authKey: secrets.authKey,
    privProtocol: privProtocolOf(secrets.privProto),
    privKey: secrets.privKey,
  };

  let session = null;
  const open = () => {
    if (session) return session;
    session = snmp.createV3Session(String(target), user, {
      port,
      retries,
      timeout,
      transport: options.transport || 'udp4',
      context: secrets.context || '',
    });
    return session;
  };

  const close = () => {
    if (!session) return;
    try {
      session.close();
    } catch {
      /* بی‌اثر */
    }
    session = null;
  };

  const get = (oids) =>
    new Promise((resolve, reject) => {
      const list = Array.isArray(oids) ? oids : [oids];
      let done = false;
      const finish = (fn, value) => {
        if (done) return;
        done = true;
        fn(value);
      };
      try {
        open().get(list, (error, varbinds) => {
          if (error) return finish(reject, mapSnmpError(error));
          return finish(
            resolve,
            (varbinds || []).filter((vb) => vb && !vb.error && vb.value !== undefined)
          );
        });
      } catch (e) {
        finish(reject, mapSnmpError(e));
      }
    });

  /**
   * walk یک زیردرخت با مهلت و سقف ردیف. اگر مهلت تمام شود، آنچه تا آن لحظه
   * خوانده شده برگردانده می‌شود (به‌جای از دست دادن کل Poll).
   */
  const walk = (oid, { deadline = Date.now() + LIMITS.deadlineMs, maxRows = LIMITS.maxRows } = {}) =>
    new Promise((resolve, reject) => {
      const rows = [];
      let done = false;
      let timedOut = false;
      const finish = (fn, value) => {
        if (done) return;
        done = true;
        fn(value);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          open().cancelRequests?.();
        } catch {
          /* بی‌اثر */
        }
        finish(resolve, rows);
      }, Math.max(250, deadline - Date.now()));
      timer.unref?.();

      try {
        open().subtree(
          oid,
          LIMITS.maxRepetitions,
          (varbinds) => {
            for (const vb of varbinds || []) {
              if (!vb || vb.error) continue;
              rows.push({ oid: String(vb.oid), type: vb.type, value: vb.value });
            }
            if (rows.length >= maxRows) return true;
            return timedOut || done;
          },
          (error) => {
            clearTimeout(timer);
            if (error && rows.length === 0) {
              finish(reject, mapSnmpError(error));
              return;
            }
            finish(resolve, rows);
          }
        );
      } catch (e) {
        clearTimeout(timer);
        finish(reject, mapSnmpError(e));
      }
    });

  return { target: String(target), get, walk, close };
}

/** ساخت کلاینت از ردیف DB + کلیدهای رمزگشایی‌شده. */
export function clientForSwitch(row, secrets) {
  return createClient(row.host, secrets, {
    timeoutMs: row.timeout_ms,
    retries: row.retries,
  });
}

/** واربیندهای get را به Map سادهٔ oid → value تبدیل می‌کند. */
export function varbindMap(varbinds) {
  const map = new Map();
  for (const vb of varbinds || []) map.set(String(vb.oid), vb.value);
  return map;
}

/** خواندن یک مقدار از Map با پیشوند OID (برای ستون‌های جدولی). */
export function valueAt(map, base, suffix) {
  return map.get(`${base}.${suffix}`);
}

/**
 * NetWatch — جمع‌آوری دادهٔ یک سوییچ
 * ----------------------------------------------------------------
 * ترتیب کار: GET سیستم → walk جدول‌های IF-MIB → FDB (Q-BRIDGE با fallback به
 * BRIDGE) → PoE/LLDP اختیاری → نرمال‌سازی → ذخیره در یک تراکنش.
 *
 * بخش‌های اختیاری هرگز کل Poll را شکست نمی‌دهند: اگر مدلی OID را نداشته باشد،
 * فقط همان بخش خالی می‌ماند (`SNMP_NOT_SUPPORTED`). شکست هستهٔ کار (GET سیستم)
 * خطای Poll است.
 */
import { LIMITS, IF, SYS, BRIDGE, QBRIDGE, PETH, LLDP, ifIndexFrom, macFromOidSuffix, suffixOf } from './oids.js';
import { counterText } from './counters.js';
import { familyOf, isPhysicalPort, isUp, normalizePortName, parseSysDescr, portKindOf, speedFromHighSpeed, stackMemberOf } from './normalize.js';
import { createClient, varbindMap } from './snmp.js';
import { markPollFailure, markPollStart, saveCollection, switchSecrets } from './store.js';

/** walk یک ستون به Map<ifIndex, value>؛ خطا/نبود OID → Map خالی. */
async function walkColumn(client, base, deadline) {
  const map = new Map();
  try {
    const rows = await client.walk(base, { deadline });
    for (const row of rows) {
      const index = ifIndexFrom(row.oid, base);
      if (index !== null) map.set(index, row.value);
    }
  } catch {
    /* ستون اختیاری/پشتیبانی‌نشده */
  }
  return map;
}

/** walk با نگاشت زیرشناسه‌های کامل به مقدار. */
async function walkRaw(client, base, deadline, maxRows = LIMITS.maxRows) {
  try {
    const rows = await client.walk(base, { deadline, maxRows });
    return rows.map((row) => ({ parts: suffixOf(row.oid, base), value: row.value }));
  } catch {
    return [];
  }
}

function text(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function intOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** نگاشت bridge-port → ifIndex از dot1dBasePortIfIndex. */
async function bridgePortMap(client, deadline) {
  const map = new Map();
  const rows = await walkRaw(client, BRIDGE.basePortIfIndex, deadline, 2000);
  for (const row of rows) {
    if (row.parts.length === 1) {
      const ifIndex = intOrNull(row.value);
      if (ifIndex !== null) map.set(row.parts[0], ifIndex);
    }
  }
  return map;
}

/** FDB: ابتدا Q-BRIDGE، اگر خالی بود BRIDGE. */
async function fetchFdb(client, bridgeMap, portsByIf, deadline) {
  const rows = await walkRaw(client, QBRIDGE.fdbPort, deadline);
  const statusRows = rows.length ? await walkRaw(client, QBRIDGE.fdbStatus, deadline) : [];
  const statusByKey = new Map(statusRows.map((row) => [row.parts.join('/'), Number(row.value)]));

  const entries = [];
  if (rows.length) {
    for (const row of rows) {
      if (row.parts.length < 7) continue;
      const vlan = row.parts[0];
      const bridgePort = Number(row.value);
      const ifIndex = bridgeMap.get(bridgePort);
      const port = ifIndex ? portsByIf.get(ifIndex) : null;
      if (!port) continue;
      const status = statusByKey.get(row.parts.join('/'));
      entries.push({
        mac: macFromOidSuffix(row.parts),
        vlan,
        ifIndex: port.ifIndex,
        portName: port.name,
        type: status === 5 ? 'static' : 'dynamic',
        ageSec: 0,
      });
    }
    if (entries.length) return entries;
  }

  // fallback: BRIDGE-MIB (اغلب فقط VLAN 1 را دارد)
  const legacy = await walkRaw(client, BRIDGE.fdbPort, deadline);
  const legacyStatus = legacy.length ? await walkRaw(client, BRIDGE.fdbStatus, deadline) : [];
  const legacyStatusByKey = new Map(legacyStatus.map((row) => [row.parts.join('/'), Number(row.value)]));
  for (const row of legacy) {
    // dot1dTpFdbEntry با MAC شش‌اکتی (بدون VLAN) ایندکس می‌شود.
    if (row.parts.length < 6) continue;
    const ifIndex = bridgeMap.get(Number(row.value));
    const port = ifIndex ? portsByIf.get(ifIndex) : null;
    if (!port) continue;
    const status = legacyStatusByKey.get(row.parts.join('/'));
    entries.push({
      mac: macFromOidSuffix(row.parts),
      vlan: 1,
      ifIndex: port.ifIndex,
      portName: port.name,
      type: status === 5 ? 'static' : 'dynamic',
      ageSec: 0,
    });
  }
  return entries;
}

/** همسایه‌های LLDP — best-effort؛ خطا هرگز Poll را متوقف نمی‌کند. */
async function fetchNeighbors(client, portsByIf, bridgeMap, deadline) {
  const names = await walkRaw(client, LLDP.remSysName, Math.min(deadline, Date.now() + 2500), 500);
  if (!names.length) return [];
  const portIds = await walkRaw(client, LLDP.remPortId, Math.min(deadline, Date.now() + 2500), 500);
  const portIdByKey = new Map(portIds.map((row) => [row.parts.join('/'), text(row.value)]));
  const out = [];
  for (const row of names) {
    if (row.parts.length < 3) continue;
    const localPortNum = row.parts[1];
    const ifIndex = bridgeMap.get(localPortNum);
    const local = ifIndex ? portsByIf.get(ifIndex) : null;
    out.push({
      localPort: local?.name || `port${localPortNum}`,
      remoteName: text(row.value),
      remotePort: portIdByKey.get(row.parts.join('/')) || '',
      platform: '',
      protocol: 'lldp',
    });
  }
  return out;
}

/** PoE: مصرف هر پورت (mW → W) و بودجهٔ کل. */
async function fetchPoe(client, deadline) {
  const out = { byIf: new Map(), budgetW: null, usedW: null };
  try {
    const rows = await walkRaw(client, PETH.portConsumption, deadline, 2000);
    for (const row of rows) {
      // pethPsePortEntry = [groupIndex, portIndex]؛ portIndex معمولاً با شمارهٔ پورت هم‌خوان است.
      const portIndex = row.parts[row.parts.length - 1];
      const mw = Number(row.value);
      if (Number.isFinite(mw) && portIndex) out.byIf.set(portIndex, Math.round(mw / 100) / 10);
    }
  } catch {
    /* اختیاری */
  }
  try {
    const budget = await client.get([PETH.mainPower, PETH.mainConsumption]);
    const map = varbindMap(budget);
    const power = Number(map.get(PETH.mainPower));
    const used = Number(map.get(PETH.mainConsumption));
    if (Number.isFinite(power) && power > 0) out.budgetW = Math.round(power);
    if (Number.isFinite(used) && used >= 0) out.usedW = Math.round(used);
  } catch {
    /* اختیاری */
  }
  return out;
}

/**
 * گرفتن یک snapshot کامل. خروجی برای `saveCollection` آماده است.
 */
export async function readSnapshot(row, secrets, { client } = {}) {
  const startedAt = Date.now();
  const deadline = startedAt + LIMITS.deadlineMs;
  const snmp = client ?? createClient(row.host, secrets, { timeoutMs: row.timeout_ms, retries: row.retries });
  try {
    const sysBindings = await snmp.get([SYS.descr, SYS.objectId, SYS.uptime, SYS.name]);
    const sys = varbindMap(sysBindings);
    const descr = text(sys.get(SYS.descr));
    const parsed = parseSysDescr(descr);
    const family = familyOf({ sysObjectId: sys.get(SYS.objectId), model: parsed.model, descr });
    const uptimeSec = Math.max(0, Math.floor((intOrNull(sys.get(SYS.uptime)) ?? 0) / 100));

    const names = await walkColumn(snmp, IF.name, deadline);
    const descrs = await walkColumn(snmp, IF.descr, deadline);
    const aliases = await walkColumn(snmp, IF.alias, deadline);
    const types = await walkColumn(snmp, IF.type, deadline);
    const admins = await walkColumn(snmp, IF.adminStatus, deadline);
    const opers = await walkColumn(snmp, IF.operStatus, deadline);
    const speeds = await walkColumn(snmp, IF.highSpeed, deadline);
    const hcIn = await walkColumn(snmp, IF.hcInOctets, deadline);
    const hcOut = await walkColumn(snmp, IF.hcOutOctets, deadline);
    // fallback برای دستگاه‌هایی که ifXTable ندارند
    const in32 = hcIn.size ? new Map() : await walkColumn(snmp, IF.inOctets, deadline);
    const out32 = hcOut.size ? new Map() : await walkColumn(snmp, IF.outOctets, deadline);
    const inErrors = await walkColumn(snmp, IF.inErrors, deadline);
    const outErrors = await walkColumn(snmp, IF.outErrors, deadline);
    const inDiscards = await walkColumn(snmp, IF.inDiscards, deadline);
    const outDiscards = await walkColumn(snmp, IF.outDiscards, deadline);

    const bridgeMap = await bridgePortMap(snmp, deadline);
    const pvids = await walkRaw(snmp, QBRIDGE.pvid, deadline, 2000);
    const vlanByBridge = new Map(pvids.map((row) => [row.parts[0], intOrNull(row.value)]));
    const poe = await fetchPoe(snmp, deadline);

    const indexes = new Set([...names.keys(), ...descrs.keys(), ...opers.keys()]);
    const ports = [];
    for (const ifIndex of [...indexes].sort((a, b) => a - b)) {
      const rawName = text(names.get(ifIndex)) || text(descrs.get(ifIndex));
      if (!rawName) continue;
      const ifType = intOrNull(types.get(ifIndex)) ?? 6;
      const descrText = text(descrs.get(ifIndex));
      if (!isPhysicalPort({ ifType, name: rawName, descr: descrText })) continue;

      const speedMbps = speedFromHighSpeed(speeds.get(ifIndex));
      const bridgePort = [...bridgeMap.entries()].find(([, index]) => index === ifIndex)?.[0] ?? null;
      const adminUp = admins.has(ifIndex) ? isUp(admins.get(ifIndex)) : true;
      const operUp = opers.has(ifIndex) ? isUp(opers.get(ifIndex)) : false;
      const kind = portKindOf({ name: rawName, speedMbps });
      const vlan = bridgePort !== null ? (vlanByBridge.get(bridgePort) ?? null) : null;

      ports.push({
        ifIndex,
        name: normalizePortName(rawName),
        rawName,
        alias: text(aliases.get(ifIndex)),
        ifType,
        member: stackMemberOf(normalizePortName(rawName)),
        kind,
        adminUp,
        operUp,
        speedMbps,
        duplex: operUp ? 'full' : null,
        vlan,
        vlanMode: vlan === null ? 'trunk' : 'access',
        bridgePort,
        capacityBps: speedMbps ? speedMbps * 1_000_000 : null,
        // BigInt باور نمی‌کند؛ مقادیر خام به‌صورت رشته حفظ می‌شوند.
        rxOctets: counterText(hcIn.get(ifIndex) ?? in32.get(ifIndex) ?? null),
        txOctets: counterText(hcOut.get(ifIndex) ?? out32.get(ifIndex) ?? null),
        inErrors: Number(inErrors.get(ifIndex)) || 0,
        outErrors: Number(outErrors.get(ifIndex)) || 0,
        inDiscards: Number(inDiscards.get(ifIndex)) || 0,
        outDiscards: Number(outDiscards.get(ifIndex)) || 0,
        crcErrors: 0,
        poeWatts: poe.byIf.get(ifIndex) ?? null,
      });
    }

    const portsByIf = new Map(ports.map((p) => [p.ifIndex, p]));
    const macs = ports.length ? await fetchFdb(snmp, bridgeMap, portsByIf, deadline) : [];
    const perPort = new Map();
    for (const mac of macs) perPort.set(mac.ifIndex, (perPort.get(mac.ifIndex) || 0) + 1);
    for (const port of ports) port.macCount = perPort.get(port.ifIndex) || 0;

    const neighbors = ports.length ? await fetchNeighbors(snmp, portsByIf, bridgeMap, Math.min(deadline, Date.now() + 3000)) : [];

    return {
      at: Date.now(),
      startedAt,
      system: {
        sysName: text(sys.get(SYS.name)) || row.name,
        sysDescr: descr,
        sysObjectId: text(sys.get(SYS.objectId)),
        uptimeSec,
        bootAt: uptimeSec ? Date.now() - uptimeSec * 1000 : null,
        model: parsed.model || row.model || '',
        firmware: parsed.firmware || row.firmware || '',
        hardware: parsed.hardware || row.hardware || '',
        serial: row.serial || '',
        family,
        tempC: row.temp_c ?? null,
        psuStatus: row.psu_status || 'unknown',
        fanStatus: row.fan_status || 'unknown',
        poeBudgetW: poe.budgetW ?? row.poe_budget_w ?? null,
        poeUsedW:
          poe.usedW ??
          (poe.byIf.size ? Math.round([...poe.byIf.values()].reduce((a, b) => a + b, 0)) : (row.poe_used_w ?? null)),
      },
      ports,
      macs,
      neighbors,
    };
  } finally {
    if (!client) snmp.close();
  }
}

/**
 * Poll کامل یک سوییچ: خواندن + ذخیره. خطاها را به کد قرارداد تبدیل و در DB
 * ثبت می‌کند و دوباره پرتاب می‌کند تا poller بداند ناموفق بوده است.
 */
export async function collectSwitch(row, secrets = null, options = {}) {
  const started = Date.now();
  markPollStart(row.id, started);
  try {
    const snapshot = await readSnapshot(row, secrets ?? switchSecrets(row), options);
    markPollStart(row.id, snapshot.at);
    const result = saveCollection(row, { ...snapshot, durationMs: Date.now() - started });
    return { ok: true, snapshot, result };
  } catch (error) {
    const code = error?.code || 'SNMP_STATUS';
    markPollFailure(row.id, error?.message || String(error), code, Date.now() - started);
    throw error;
  }
}

/**
 * تشخیص گام‌به‌گام برای فرم افزودن سوییچ.
 * مراحل: udp → engine → auth → ifCount → sampleWalk
 */
export async function diagnoseSwitch(row, secrets) {
  const steps = [];
  const startedAt = Date.now();
  const deadline = startedAt + LIMITS.deadlineMs;
  const client = createClient(row.host, secrets, { timeoutMs: row.timeout_ms, retries: row.retries });
  try {
    let t = Date.now();
    try {
      const bindings = await client.get([SYS.descr]);
      const ok = bindings.length > 0;
      steps.push({ step: 'udp', ok, ms: Date.now() - t, detail: ok ? 'پاسخ UDP/161 دریافت شد.' : 'پاسخی نرسید.' });
      t = Date.now();
      steps.push({
        step: 'engine',
        ok,
        ms: Date.now() - t,
        detail: ok ? 'کشف engine و پنجرهٔ زمانی انجام شد.' : 'discovery ناموفق بود.',
      });
      t = Date.now();
      steps.push({
        step: 'auth',
        ok,
        ms: Date.now() - t,
        detail: ok ? 'authPriv پذیرفته شد.' : 'احراز هویت رد شد.',
      });
      t = Date.now();
      const names = await walkColumn(client, IF.name, deadline);
      steps.push({
        step: 'ifCount',
        ok: names.size > 0,
        ms: Date.now() - t,
        detail: names.size ? `${names.size} رابط خوانده شد.` : 'جدول رابط‌ها خالی بود.',
      });
      t = Date.now();
      const sample = await client.get([SYS.uptime, SYS.name]);
      steps.push({
        step: 'sampleWalk',
        ok: sample.length > 0,
        ms: Date.now() - t,
        detail: sample.length ? 'نمونهٔ پایانی موفق بود.' : 'خواندن نمونهٔ پایانی ناموفق بود.',
      });
      return { ok: steps.every((s) => s.ok), steps, durationMs: Date.now() - startedAt };
    } catch (error) {
      const mapped = error?.code ? error : null;
      const failedStep = steps.length ? ['udp', 'engine', 'auth', 'ifCount', 'sampleWalk'][steps.length] : 'udp';
      steps.push({
        step: failedStep,
        ok: false,
        ms: Date.now() - t,
        detail: mapped ? mapped.message : String(error?.message || error),
      });
      return { ok: false, steps, durationMs: Date.now() - startedAt, errorCode: error?.code || 'SNMP_STATUS' };
    }
  } finally {
    client.close();
  }
}

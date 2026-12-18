/**
 * NetWatch — API پایش سوییچ‌ها
 * ----------------------------------------------------------------
 * فقط خواندن از سوییچ: هیچ مسیر SET/کنترل روی دستگاه وجود ندارد.
 * مجوز: switches:read برای همهٔ نقش‌ها، switches:write برای operator به بالا.
 * پاسخ‌ها no-store هستند و هیچ کلید SNMP برنمی‌گردانند.
 */
import express from 'express';
import { routePermission } from '../permissions.js';
import { diagnoseSwitch } from '../switch-monitoring/collect.js';
import { pollSwitchNow } from '../switch-monitoring/poller.js';
import {
  createSwitch,
  deleteSwitch,
  getSwitchDetail,
  getSwitchRow,
  listSwitchRows,
  macsFor,
  neighborsFor,
  pollsFor,
  portsFor,
  publicSummary,
  seriesFor,
  setPortWatch,
  sparklinesFor,
  updateSwitch,
} from '../switch-monitoring/store.js';
import { switchSecrets } from '../switch-monitoring/store.js';

const router = express.Router();

router.use(routePermission({ read: 'switches:read', write: 'switches:write' }));

function fail(res, error, fallback = 'عملیات سوییچ انجام نشد.') {
  const status = Number(error?.status) || 400;
  return res.status(status).json({ error: String(error?.message || fallback), errors: error?.errors || undefined });
}

function idOf(req) {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

router.get('/', (req, res) => {
  const rows = listSwitchRows();
  const q = String(req.query.q || '')
    .trim()
    .toLocaleLowerCase('fa');
  const health = String(req.query.health || '');
  const family = String(req.query.family || '');
  const items = [];
  for (const row of rows) {
    const summary = publicSummary(row);
    if (health && summary.health !== health) continue;
    if (family && summary.family !== family) continue;
    if (q) {
      const haystack = [summary.name, summary.ip, summary.model, summary.location, summary.role, summary.firmware]
        .join(' ')
        .toLocaleLowerCase('fa');
      if (!haystack.includes(q)) continue;
    }
    items.push(summary);
  }
  const spark = sparklinesFor(rows.map((r) => r.id), 30);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    items: items.map((item) => ({ ...item, spark: spark[item.id] || { rx: [], tx: [] } })),
    generatedAt: Date.now(),
  });
});

router.get('/models', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    families: [
      { value: 'cbs350', label: 'Cisco CBS350', portExample: 'Gi1/0/1' },
      { value: 'catalyst9200', label: 'Cisco Catalyst 9200', portExample: 'GigabitEthernet1/0/1' },
      { value: 'generic', label: 'سوییچ عمومی', portExample: 'Gi1/0/1' },
    ],
    authProtocols: ['sha256', 'sha', 'sha512', 'md5'],
    privProtocols: ['aes256', 'aes', 'des'],
  });
});

/** تست اتصال پیش از ذخیره: بدنهٔ کامل اعتبارنامه، بدون ثبت سوییچ. */
router.post('/test', async (req, res) => {
  const body = req.body || {};
  const host = String(body.host || body.ip || '').trim();
  if (!host) return res.status(400).json({ error: 'آدرس سوییچ الزامی است.' });
  const row = {
    host,
    timeout_ms: Math.max(500, Math.min(30000, Number(body.timeoutMs) || 1500)),
    retries: Math.max(0, Math.min(5, Number(body.retries ?? 1))),
  };
  const secrets = {
    user: String(body.snmpUser || '').trim(),
    authProto: String(body.authProto || 'sha256'),
    privProto: String(body.privProto || 'aes256'),
    authKey: String(body.authKey || ''),
    privKey: String(body.privKey || ''),
    context: String(body.snmpContext || ''),
  };
  try {
    const result = await diagnoseSwitch(row, secrets);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (e) {
    return fail(res, e, 'تست اتصال انجام نشد.');
  }
});

router.post('/', (req, res) => {
  try {
    const created = createSwitch(req.body || {});
    res.status(201).json(created);
  } catch (e) {
    fail(res, e);
  }
});

router.get('/:id', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  const detail = getSwitchDetail(id);
  if (!detail) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json(detail);
});

router.patch('/:id', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  try {
    const updated = updateSwitch(id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
    return res.json(updated);
  } catch (e) {
    return fail(res, e);
  }
});

router.delete('/:id', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  if (!deleteSwitch(id)) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  res.status(204).end();
});

router.post('/:id/collect', async (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  const row = getSwitchRow(id);
  if (!row) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  const result = await pollSwitchNow(id);
  if (!result.ok) {
    return res.status(502).json({
      error: result.error || 'پول سوییچ ناموفق بود.',
      code: result.errorCode,
    });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, durationMs: result.durationMs, detail: getSwitchDetail(id) });
});

router.post('/:id/test', async (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  const row = getSwitchRow(id);
  if (!row) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  try {
    const result = await diagnoseSwitch(row, switchSecrets(row));
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  } catch (e) {
    fail(res, e, 'تست اتصال انجام نشد.');
  }
});

router.get('/:id/ports', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  const row = getSwitchRow(id);
  if (!row) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: portsFor(id), counts: publicSummary(row).counts });
});

router.patch('/:id/ports/:ifIndex/watch', (req, res) => {
  const id = idOf(req);
  const ifIndex = Number(req.params.ifIndex);
  if (!id || !Number.isInteger(ifIndex) || ifIndex <= 0) {
    return res.status(400).json({ error: 'شناسهٔ پورت نامعتبر است.' });
  }
  if (!setPortWatch(id, ifIndex, Boolean(req.body?.watch))) {
    return res.status(404).json({ error: 'پورت یافت نشد.' });
  }
  return res.json({ ok: true, ifIndex, watch: Boolean(req.body?.watch) });
});

router.get('/:id/series', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  if (!getSwitchRow(id)) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  const range = String(req.query.range || '1h');
  const portsParam = String(req.query.ports || 'all');
  const ifIndexes =
    portsParam === 'all'
      ? null
      : portsParam
          .split(',')
          .map((v) => Number(v))
          .filter((v) => Number.isInteger(v) && v > 0);
  res.setHeader('Cache-Control', 'no-store');
  res.json(seriesFor(id, range, ifIndexes));
});

router.get('/:id/macs', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  if (!getSwitchRow(id)) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: macsFor(id) });
});

router.get('/:id/neighbors', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  if (!getSwitchRow(id)) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: neighborsFor(id) });
});

router.get('/:id/polls', (req, res) => {
  const id = idOf(req);
  if (!id) return res.status(400).json({ error: 'شناسهٔ سوییچ نامعتبر است.' });
  if (!getSwitchRow(id)) return res.status(404).json({ error: 'سوییچ یافت نشد.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: pollsFor(id) });
});

export default router;

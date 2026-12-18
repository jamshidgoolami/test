import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Cable, Network, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import { useUrlParams } from '../lib/params';
import { faDigits, fmtRelative } from '../lib/format';
import { Badge, Card, EmptyState, HelpTip, Progress, StatCard } from '../components/ui';
import { PortTrafficChart, TrafficLegend } from '../features/switches/PortTrafficChart';
import { SwitchHealthBadge, SWITCH_HEALTH_META, familyMeta, portUsage, usageColor } from '../features/switches/shared';
import { formatBitrate } from '../features/servers/shared';
import { demoPortTraffic, demoSwitchDetail, demoSwitchSummaries, demoSwitchTraffic } from '../features/switches/demo';
import type { SwitchFamily, SwitchHealth, SwitchSummary } from '../lib/types';

const HEALTH_FILTERS: { value: '' | SwitchHealth; label: string }[] = [
  { value: '', label: 'همه' },
  { value: 'ok', label: 'سالم' },
  { value: 'warning', label: 'هشدار' },
  { value: 'critical', label: 'بحرانی' },
];

const FAMILY_FILTERS: { value: '' | SwitchFamily; label: string }[] = [
  { value: '', label: 'همهٔ مدل‌ها' },
  { value: 'cbs350', label: 'CBS350' },
  { value: 'catalyst9200', label: 'Catalyst 9200' },
  { value: 'generic', label: 'عمومی' },
];

/** خلاصهٔ نمایشی؛ در نسخهٔ نهایی از سرور خوانده می‌شود */
const DEMO = demoSwitchSummaries().map((s) => ({ ...s, lastPollAt: Date.now() - (s.id % 5) * 12_000 - 6_000 }));

export default function Switches() {
  const { params, setParam, resetParams } = useUrlParams();
  const [search, setSearch] = useState('');
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const [spinning, setSpinning] = useState(false);

  const health = (params.get('health') ?? '') as '' | SwitchHealth;
  const family = (params.get('family') ?? '') as '' | SwitchFamily;

  const items = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('fa');
    return DEMO.filter((sw) => {
      if (health && sw.health !== health) return false;
      if (family && sw.family !== family) return false;
      if (!needle) return true;
      return [sw.name, sw.ip, sw.model, sw.location, sw.role, sw.firmware]
        .join(' ')
        .toLocaleLowerCase('fa')
        .includes(needle);
    });
  }, [search, health, family]);

  const summary = useMemo(() => {
    const all = DEMO;
    const ports = all.reduce(
      (acc, s) => {
        acc.total += s.counts.total;
        acc.up += s.counts.up;
        acc.active += s.counts.active;
        acc.idle += s.counts.idle;
        acc.down += s.counts.down;
        acc.disabled += s.counts.disabled;
        acc.error += s.counts.error;
        return acc;
      },
      { total: 0, up: 0, active: 0, idle: 0, down: 0, disabled: 0, error: 0 }
    );
    return {
      total: all.length,
      enabled: all.filter((s) => s.enabled).length,
      ok: all.filter((s) => s.health === 'ok').length,
      warning: all.filter((s) => s.health === 'warning').length,
      critical: all.filter((s) => s.health === 'critical').length,
      stale: all.filter((s) => s.stale).length,
      ports,
      rx: all.reduce((s, x) => s + x.rxBps, 0),
      tx: all.reduce((s, x) => s + x.txBps, 0),
      macs: all.reduce((s, x) => s + x.macCount, 0),
    };
  }, []);

  const refresh = () => {
    setSpinning(true);
    setRefreshedAt(Date.now());
    window.setTimeout(() => setSpinning(false), 700);
  };

  const traffic = useMemo(() => demoSwitchTraffic(1, 60), []);

  return (
    <div className="space-y-4">
      {/* سرصفحه */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink-800">
            <Network size={21} className="text-accent" /> پایش سوییچ‌ها
            <HelpTip text="دادهٔ این صفحه فعلاً نمایشی است تا طرح رابط کاربری تأیید شود. پس از تأیید، از سوییچ‌ها با SNMPv3 خوانده می‌شود." />
          </h2>
          <p className="mt-1 text-xs text-ink-500">
            {faDigits(summary.total)} سوییچ · {faDigits(summary.ports.total)} پورت · آخرین بازخوانی{' '}
            {fmtRelative(refreshedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip border-sun-200 bg-sun-50 text-warning">
            <span className="h-1.5 w-1.5 rounded-full bg-sun-500" aria-hidden />
            دادهٔ نمایشی
          </span>
          <button type="button" className="btn-ghost btn-xs" onClick={refresh} disabled={spinning}>
            <RefreshCw size={14} className={spinning ? 'animate-spin' : ''} /> به‌روزرسانی
          </button>
        </div>
      </div>

      {/* آمار کلی */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="سوییچ‌ها"
          value={faDigits(summary.total)}
          hint={`${faDigits(summary.enabled)} فعال در پایش`}
          icon={<Network size={18} />}
        />
        <StatCard
          label="پورت‌های متصل"
          value={faDigits(summary.ports.up)}
          hint={`از ${faDigits(summary.ports.total)} پورت · ${faDigits(portUsage(summary.ports))}٪`}
          icon={<Cable size={18} />}
          tone="emerald"
        />
        <StatCard
          label="نیازمند بررسی"
          value={faDigits(summary.warning + summary.critical)}
          hint={`${faDigits(summary.critical)} بحرانی · ${faDigits(summary.ports.error)} پورت خطادار`}
          icon={<TriangleAlert size={18} />}
          tone={summary.critical > 0 ? 'red' : 'sun'}
        />
        <StatCard
          label="ترافیک کل"
          value={formatBitrate(summary.rx + summary.tx)}
          hint={`↓ ${formatBitrate(summary.rx)} · ↑ ${formatBitrate(summary.tx)}`}
          icon={<Activity size={18} />}
          tone="violet"
        />
      </div>

      {/* نمودار ترافیک کل + توزیع پورت‌ها */}
      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-ink-800">ترافیک مجموع سوییچ‌ها</h3>
              <HelpTip text="جمع ترافیک همهٔ پورت‌های متصل در ۲۰ سوییچ، با نمونهٔ یک‌دقیقه‌ای. ارتفاع کم است تا فقط روند دیده شود." />
            </div>
            <TrafficLegend />
          </div>
          <PortTrafficChart points={traffic.points} height={120} />
          <p className="mt-1.5 text-[10.5px] text-ink-400">
            بازهٔ یک ساعته · نمونه هر ۱ دقیقه · {faDigits(traffic.points.length)} نقطه
          </p>
        </Card>

        <Card>
          <h3 className="text-sm font-semibold text-ink-800">توزیع پورت‌ها</h3>
          <div className="mt-3 space-y-2.5">
            <PortBar label="فعال" value={summary.ports.active} total={summary.ports.total} color="#16a34a" />
            <PortBar label="متصل بی‌ترافیک" value={summary.ports.idle} total={summary.ports.total} color="#0ea5e9" />
            <PortBar label="قطع" value={summary.ports.down} total={summary.ports.total} color="#94a3b8" />
            <PortBar label="غیرفعال" value={summary.ports.disabled} total={summary.ports.total} color="#64748b" />
            <PortBar label="خطا" value={summary.ports.error} total={summary.ports.total} color="#dc2626" />
          </div>
          <div className="mt-4 border-t border-ink-100 pt-3 text-[11px] text-ink-500">
            <div className="flex items-center justify-between">
              <span>MAC یادگرفته‌شده</span>
              <span className="num font-medium text-ink-700">{faDigits(summary.macs)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between">
              <span>دادهٔ کهنه (بدون پاسخ)</span>
              <span className="num font-medium text-ink-700">{faDigits(summary.stale)}</span>
            </div>
          </div>
        </Card>
      </div>

      {/* فیلترها */}
      <Card padded={false} className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={14} className="absolute top-1/2 right-3 -translate-y-1/2 text-ink-400" />
            <input
              className="field pr-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جست‌وجوی نام، IP، مدل یا محل نصب…"
              aria-label="جست‌وجوی سوییچ"
            />
          </div>
          {HEALTH_FILTERS.map((f) => (
            <button
              key={f.value || 'all'}
              type="button"
              onClick={() => setParam('health', f.value)}
              className={`chip border transition ${
                health === f.value
                  ? 'border-brand-200 bg-brand-50 text-accent'
                  : 'border-ink-200 bg-surface text-ink-500 hover:border-brand-200'
              }`}
            >
              {f.value ? (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: SWITCH_HEALTH_META[f.value].color }}
                  aria-hidden
                />
              ) : null}
              {f.label}
            </button>
          ))}
          <span className="mx-1 hidden h-5 w-px bg-ink-200 sm:block" aria-hidden />
          <select
            className="field w-auto py-1.5 text-xs"
            value={family}
            onChange={(e) => setParam('family', e.target.value)}
            aria-label="فیلتر مدل"
          >
            {FAMILY_FILTERS.map((f) => (
              <option key={f.value || 'all'} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <span className="ms-auto text-[11px] text-ink-400">{faDigits(items.length)} سوییچ</span>
        </div>
      </Card>

      {/* فهرست */}
      {items.length === 0 ? (
        <EmptyState
          title="سوییچی با این فیلتر پیدا نشد"
          description="عبارت جست‌وجو یا فیلترها را تغییر دهید."
          icon={<Network size={24} />}
          action={
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => {
                setSearch('');
                resetParams();
              }}
            >
              پاک‌کردن فیلترها
            </button>
          }
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="min-w-[230px]">سوییچ</th>
                <th>وضعیت</th>
                <th className="min-w-[190px]">پورت‌ها</th>
                <th className="text-center" title="لینک up">
                  متصل
                </th>
                <th className="text-center" title="لینک up + ترافیک یا MAC در ۵ دقیقهٔ اخیر">
                  فعال
                </th>
                <th className="text-center" title="لینک up ولی بدون ترافیک">
                  بی‌کار
                </th>
                <th className="text-center" title="لینک down یا admin down">
                  قطع
                </th>
                <th className="min-w-[140px]">ترافیک ۱ ساعت</th>
                <th className="text-center">MAC</th>
                <th className="text-left">آخرین پول</th>
              </tr>
            </thead>
            <tbody>
              {items.map((sw) => (
                <Row key={sw.id} sw={sw} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11px] text-ink-400">
        «متصل» یعنی لینک up، «فعال» یعنی لینک up با ترافیک یا MAC یادگرفته‌شده در ۵ دقیقهٔ گذشته، و «بی‌کار» یعنی لینک
        up ولی بدون ترافیک. برای جزئیات هر پورت روی نام سوییچ بزنید.
      </p>
    </div>
  );
}

function Row({ sw }: { sw: SwitchSummary }) {
  const pct = portUsage(sw.counts);
  const fam = familyMeta(sw.family);

  return (
    <tr>
      <td>
        <div className="flex items-start gap-2.5">
          <span
            className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-soft"
            style={{ background: `${SWITCH_HEALTH_META[sw.health].color}14` }}
            aria-hidden
          >
            <Network size={15} style={{ color: SWITCH_HEALTH_META[sw.health].color }} />
          </span>
          <div className="min-w-0">
            <Link to={`/switches/${sw.id}`} className="block truncate font-semibold text-ink-800 hover:text-accent">
              {sw.name}
            </Link>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-400">
              <span dir="ltr" className="num">
                {sw.ip}
              </span>
              <span className="truncate">{sw.model}</span>
              {sw.source === 'demo' ? <Badge tone="ink">نمایشی</Badge> : null}
            </div>
            <p className="mt-0.5 truncate text-[10.5px] text-ink-400">{sw.location}</p>
          </div>
        </div>
      </td>
      <td>
        <div className="flex flex-col items-start gap-1">
          <SwitchHealthBadge health={sw.health} />
          {sw.stale ? (
            <span className="text-[10px] text-danger">دادهٔ کهنه</span>
          ) : sw.counts.error > 0 ? (
            <span className="text-[10px] text-warning">{faDigits(sw.counts.error)} پورت خطادار</span>
          ) : null}
        </div>
      </td>
      <td>
        <div className="flex items-center gap-2">
          <div className="w-24">
            <Progress value={pct} color={usageColor(pct)} height={5} />
          </div>
          <span className="num text-[11px] text-ink-500">{faDigits(pct)}٪</span>
        </div>
        <div className="mt-1 flex h-1.5 w-full max-w-[190px] overflow-hidden rounded-pill bg-ink-100" aria-hidden>
          <span style={{ width: `${(sw.counts.active / sw.counts.total) * 100}%`, background: '#16a34a' }} />
          <span style={{ width: `${(sw.counts.idle / sw.counts.total) * 100}%`, background: '#0ea5e9' }} />
          <span style={{ width: `${(sw.counts.error / sw.counts.total) * 100}%`, background: '#dc2626' }} />
          <span style={{ width: `${(sw.counts.down / sw.counts.total) * 100}%`, background: '#cbd5e1' }} />
          <span style={{ width: `${(sw.counts.disabled / sw.counts.total) * 100}%`, background: '#94a3b8' }} />
        </div>
        <span className="mt-1 block text-[10.5px] text-ink-400">
          {faDigits(sw.counts.total)} پورت · {fam.portExample}
        </span>
      </td>
      <td className="text-center">
        <CountCell value={sw.counts.up} total={sw.counts.total} color="#16a34a" label="متصل" />
      </td>
      <td className="text-center">
        <CountCell value={sw.counts.active} total={sw.counts.total} color="#0ea5e9" label="فعال" />
      </td>
      <td className="text-center">
        <CountCell value={sw.counts.idle} total={sw.counts.total} color="#94a3b8" label="بی‌کار" />
      </td>
      <td className="text-center">
        <CountCell
          value={sw.counts.down + sw.counts.disabled}
          total={sw.counts.total}
          color={sw.counts.down + sw.counts.disabled > 0 ? '#d97706' : '#94a3b8'}
          label="قطع"
        />
      </td>
      <td>
        <MiniTraffic swId={sw.id} />
      </td>
      <td className="num text-center text-[11px] text-ink-600">{faDigits(sw.macCount)}</td>
      <td className="text-left">
        <span className="text-[11px] text-ink-500">{fmtRelative(sw.lastPollAt)}</span>
        <span className="mt-0.5 block text-[10px] text-ink-400" dir="ltr">
          {sw.lastPollOk ? (demoSwitchDetail(sw.id)?.system.snmpProfile ?? 'authPriv') : 'timeout'}
        </span>
      </td>
    </tr>
  );
}

function CountCell({ value, total, color, label }: { value: number; total: number; color: string; label: string }) {
  return (
    <span
      className="num inline-block text-sm font-semibold"
      style={{ color: value === 0 ? 'var(--nw-ink-300)' : color }}
      title={`${label}: ${faDigits(value)} از ${faDigits(total)}`}
    >
      {faDigits(value)}
    </span>
  );
}

function MiniTraffic({ swId }: { swId: number }) {
  const series = useMemo(() => demoPortTraffic(swId, 1, 60), [swId]);
  return (
    <div className="w-[130px]" dir="ltr">
      <PortTrafficChart points={series.points} height={34} showAxis={false} />
    </div>
  );
}

function PortBar({ label, value, total, color }: { label: string; value: number; total: number; color: string }) {
  const pct = total ? (value / total) * 100 : 0;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-ink-500">
          <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden />
          {label}
        </span>
        <span className="num text-ink-600">
          {faDigits(value)}
          <span className="text-ink-400"> / {faDigits(total)}</span>
        </span>
      </div>
      <Progress value={pct} color={color} height={4} />
    </div>
  );
}

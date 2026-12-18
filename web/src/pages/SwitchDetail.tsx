import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Cable,
  CheckCircle2,
  Clock,
  Cpu,
  EthernetPort,
  Layers,
  ListFilter,
  Network,
  PlugZap,
  RefreshCw,
  Router,
  Search,
  ShieldCheck,
  Table2,
  Thermometer,
  TriangleAlert,
  Unplug,
  Wifi,
} from 'lucide-react';
import { Badge, Card, CardHeader, EmptyState, Progress, Tabs } from '../components/ui';
import { PortTrafficChart, TrafficLegend } from '../features/switches/PortTrafficChart';
import { Faceplate } from '../features/switches/Faceplate';
import {
  PORT_STATE_META,
  PORT_STATE_ORDER,
  SwitchHealthBadge,
  familyMeta,
  portStateMeta,
} from '../features/switches/shared';
import { formatBitrate, formatTemp, formatUptime } from '../features/servers/shared';
import { demoPortTraffic, demoSwitchDetail } from '../features/switches/demo';
import { faDigits, fmtDateTime, fmtRelative } from '../lib/format';
import type { SwitchEvent, SwitchPort, SwitchPortState } from '../lib/types';

type TabKey = 'ports' | 'macs' | 'events' | 'system' | 'snmp';

const TABS: { value: TabKey; label: string; icon: ReactNode }[] = [
  { value: 'ports', label: 'پورت‌ها', icon: <EthernetPort size={14} /> },
  { value: 'macs', label: 'جدول MAC', icon: <Table2 size={14} /> },
  { value: 'events', label: 'رویدادها', icon: <Activity size={14} /> },
  { value: 'system', label: 'سخت‌افزار', icon: <Cpu size={14} /> },
  { value: 'snmp', label: 'SNMP و پول', icon: <ShieldCheck size={14} /> },
];

export default function SwitchDetail() {
  const { id } = useParams();
  const switchId = Number(id);
  const detail = useMemo(() => demoSwitchDetail(switchId), [switchId]);
  const [tab, setTab] = useState<TabKey>('ports');
  const [stateFilter, setStateFilter] = useState<'' | SwitchPortState>('');
  const [portSearch, setPortSearch] = useState('');
  const [activePort, setActivePort] = useState<number | null>(null);
  const [spinning, setSpinning] = useState(false);

  if (!detail) {
    return (
      <EmptyState
        title="سوییچ پیدا نشد"
        description="شناسه در آدرس معتبر نیست. به فهرست سوییچ‌ها برگردید."
        icon={<Network size={24} />}
        action={
          <Link to="/switches" className="btn-ghost btn-xs">
            فهرست سوییچ‌ها
          </Link>
        }
      />
    );
  }

  const { counts, system } = detail;
  const pct = counts.total ? Math.round((counts.up / counts.total) * 100) : 0;

  const ports = useMemo(() => {
    const needle = portSearch.trim().toLowerCase();
    return detail.ports.filter((p) => {
      if (stateFilter && p.state !== stateFilter) return false;
      if (!needle) return true;
      return `${p.name} ${p.short} ${p.alias} ${p.vlan ?? ''}`.toLowerCase().includes(needle);
    });
  }, [detail.ports, stateFilter, portSearch]);

  const refresh = () => {
    setSpinning(true);
    window.setTimeout(() => setSpinning(false), 700);
  };

  const selectPort = (port: SwitchPort) => {
    setActivePort(port.index);
    // اگر کاربر در تب دیگری است، اول به فهرست پورت‌ها برمی‌گردیم تا اسکرول معنا داشته باشد.
    setTab('ports');
    window.requestAnimationFrame(() => {
      document.getElementById(`port-row-${port.index}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  };

  return (
    <div className="space-y-4">
      {/* سرصفحه */}
      <div>
        <Link
          to="/switches"
          className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-ink-500 hover:text-accent"
        >
          <ArrowRight size={14} /> بازگشت به سوییچ‌ها
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-ink-800">
              <span className="grid h-8 w-8 place-items-center rounded-soft bg-brand-50 text-accent">
                <Network size={17} />
              </span>
              {detail.name}
              <SwitchHealthBadge health={detail.health} />
              <Badge tone="ink">{familyMeta(detail.family).label}</Badge>
              {detail.source === 'demo' ? <Badge tone="sun">نمایشی</Badge> : null}
              {detail.stale ? <Badge tone="red">دادهٔ کهنه</Badge> : null}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-500" dir="ltr">
              <span className="num">{detail.ip}</span>
              <span aria-hidden>·</span>
              <span>{detail.model}</span>
              <span aria-hidden>·</span>
              <span>fw {system.firmware}</span>
              <span aria-hidden>·</span>
              <span>VLAN {faDigits(system.mgmtVlan)}</span>
              <span aria-hidden>·</span>
              <span>{system.stackMembers > 1 ? `stack ×${system.stackMembers}` : 'standalone'}</span>
            </div>
            <p className="mt-1 text-[11px] text-ink-400">{detail.location}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip border-ink-200 bg-ink-50 text-ink-500">
              <Clock size={12} /> آخرین پول {fmtRelative(detail.lastPollAt)}
            </span>
            <button type="button" className="btn-ghost btn-xs" onClick={refresh} disabled={spinning}>
              <RefreshCw size={14} className={spinning ? 'animate-spin' : ''} /> به‌روزرسانی
            </button>
          </div>
        </div>
      </div>

      {detail.stale ? (
        <div className="flex items-start gap-2 rounded-soft border border-red-200 bg-red-50 px-3 py-2 text-xs text-danger">
          <TriangleAlert size={15} className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p className="font-medium">آخرین پول ناموفق بوده است؛ اعداد این صفحه قابل اعتماد نیستند.</p>
            <p className="mt-0.5 truncate font-mono text-[11px] opacity-80" dir="ltr" title={detail.lastPollError ?? ''}>
              {detail.lastPollError}
            </p>
          </div>
        </div>
      ) : null}

      {/* سنجه‌ها */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Metric
          label="پورت متصل"
          value={`${faDigits(counts.up)}/${faDigits(counts.total)}`}
          hint={`${faDigits(pct)}٪ اشغال`}
          icon={<Cable size={16} />}
          color="#16a34a"
        />
        <Metric
          label="فعال"
          value={faDigits(counts.active)}
          hint={`${faDigits(counts.idle)} بی‌ترافیک`}
          icon={<Activity size={16} />}
          color="#0ea5e9"
        />
        <Metric
          label="قطع / غیرفعال"
          value={faDigits(counts.down + counts.disabled)}
          hint={`${faDigits(counts.disabled)} admin down`}
          icon={<Unplug size={16} />}
          color="#94a3b8"
        />
        <Metric
          label="پورت خطادار"
          value={faDigits(counts.error)}
          hint="خطا یا CRC در بازه"
          icon={<TriangleAlert size={16} />}
          color={counts.error ? '#dc2626' : '#94a3b8'}
        />
        <Metric
          label="ترافیک"
          value={formatBitrate(detail.rxBps + detail.txBps)}
          hint={`↓ ${formatBitrate(detail.rxBps)} · ↑ ${formatBitrate(detail.txBps)}`}
          icon={<Wifi size={16} />}
          color="#7c3aed"
        />
        <Metric
          label="MAC"
          value={faDigits(detail.macCount)}
          hint={`${faDigits(system.tempC ?? 0)}°C · PoE ${faDigits(system.poeUsedW ?? 0)}W`}
          icon={<Table2 size={16} />}
          color="#0f766e"
        />
      </div>

      {/* نمای فیزیکی همیشه بالای صفحه است: نگاه اول باید «کدام پورت» را نشان دهد،
          نه فهرست عددی. تب‌ها فقط محتوای زیر آن را عوض می‌کنند. */}
      <div className="space-y-2">
        <Faceplate ports={detail.ports} activePort={activePort} onSelect={selectPort} memberCount={system.stackMembers} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-ink-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#16a34a]" aria-hidden /> {faDigits(counts.active)} فعال
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#0ea5e9]" aria-hidden /> {faDigits(counts.idle)} بی‌ترافیک
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#94a3b8]" aria-hidden /> {faDigits(counts.down)} قطع
          </span>
          {counts.disabled > 0 ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#64748b]" aria-hidden /> {faDigits(counts.disabled)} غیرفعال
            </span>
          ) : null}
          {counts.error > 0 ? (
            <span className="inline-flex items-center gap-1.5 text-danger">
              <span className="h-2 w-2 rounded-full bg-[#dc2626]" aria-hidden /> {faDigits(counts.error)} خطادار
            </span>
          ) : null}
          <span className="ms-auto text-ink-400">برای دیدن جزئیات هر پورت، روی آن در نمای بالا بزنید.</span>
        </div>
      </div>

      <Tabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'ports' && (
        <div className="space-y-3">
          <Card padded={false} className="p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[190px] flex-1">
                <Search size={14} className="absolute top-1/2 right-3 -translate-y-1/2 text-ink-400" />
                <input
                  className="field pr-9"
                  value={portSearch}
                  onChange={(e) => setPortSearch(e.target.value)}
                  placeholder="جست‌وجوی پورت، برچسب یا VLAN…"
                  aria-label="جست‌وجوی پورت"
                />
              </div>
              <button
                type="button"
                onClick={() => setStateFilter('')}
                className={`chip border ${
                  stateFilter === ''
                    ? 'border-brand-200 bg-brand-50 text-accent'
                    : 'border-ink-200 bg-surface text-ink-500'
                }`}
              >
                همه ({faDigits(detail.ports.length)})
              </button>
              {PORT_STATE_ORDER.map((s) => {
                const count = detail.ports.filter((p) => p.state === s).length;
                const meta = PORT_STATE_META[s];
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStateFilter(s)}
                    className={`chip border ${
                      stateFilter === s
                        ? 'border-brand-200 bg-brand-50 text-accent'
                        : 'border-ink-200 bg-surface text-ink-500'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} aria-hidden />
                    {meta.short} ({faDigits(count)})
                  </button>
                );
              })}
              <span className="ms-auto inline-flex items-center gap-2">
                <TrafficLegend />
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[10.5px] text-ink-400">
              <ListFilter size={12} /> {faDigits(ports.length)} پورت نمایش داده می‌شود · نمودارها فقط وقتی در دید باشند
              رسم می‌شوند
            </div>
          </Card>

          {ports.length === 0 ? (
            <EmptyState
              title="پورتی با این فیلتر نیست"
              description="فیلتر وضعیت یا جست‌وجو را تغییر دهید."
              icon={<EthernetPort size={22} />}
            />
          ) : (
            <div className="space-y-2">
              {ports.map((port) => (
                <PortRow
                  key={port.index}
                  switchId={detail.id}
                  port={port}
                  active={activePort === port.index}
                  onFocusPort={() => setActivePort(port.index)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'macs' && <MacTable detail={detail} />}
      {tab === 'events' && <EventsPanel events={detail.events} />}
      {tab === 'system' && <SystemPanel detail={detail} />}
      {tab === 'snmp' && <SnmpPanel detail={detail} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* پورت                                                               */
/* ------------------------------------------------------------------ */

function PortRow({
  switchId,
  port,
  active,
  onFocusPort,
}: {
  switchId: number;
  port: SwitchPort;
  active: boolean;
  onFocusPort: () => void;
}) {
  const meta = portStateMeta(port.state);
  const [visible, setVisible] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);

  // با ۴۸ ردیف، رسم هم‌زمان ۴۸ نمودار روی دستگاه ضعیف کند است؛ هر نمودار وقتی
  // نزدیک دید شد ساخته می‌شود و یک‌بار ساخته‌شده می‌ماند.
  useEffect(() => {
    const el = rowRef.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '300px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  const series = useMemo(
    () => (visible ? demoPortTraffic(switchId, port.index, 60) : null),
    [visible, switchId, port.index]
  );

  const down = port.state === 'down' || port.state === 'disabled';

  return (
    <div
      id={`port-row-${port.index}`}
      ref={rowRef}
      className={`card-flat p-3 transition ${active ? 'ring-2 ring-brand-400/60' : ''}`}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        {/* شناسه و وضعیت */}
        <div className="w-full shrink-0 md:w-[210px]">
          <div className="flex items-center gap-2">
            <span
              className="grid h-7 w-7 shrink-0 place-items-center rounded-soft"
              style={{ background: `${meta.color}18`, color: meta.color }}
              aria-hidden
            >
              {port.kind === 'sfp' ? <Layers size={13} /> : <EthernetPort size={13} />}
            </span>
            <button
              type="button"
              onClick={onFocusPort}
              className="truncate text-left text-[12.5px] font-semibold text-ink-800 hover:text-accent"
              dir="ltr"
              title={port.name}
            >
              {port.name}
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span
              className="chip"
              style={{ color: meta.color, background: `${meta.color}14`, borderColor: `${meta.color}33` }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} aria-hidden />
              {meta.label}
            </span>
            {port.speedMbps ? (
              <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
                {port.speedMbps >= 1000 ? `${port.speedMbps / 1000}G` : `${port.speedMbps}M`}
                {port.duplex === 'half' ? ' half' : ''}
              </span>
            ) : null}
            {port.vlan != null ? (
              <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
                VLAN {port.vlan}
                {port.vlanMode === 'trunk' ? ' · trunk' : ''}
              </span>
            ) : (
              <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
                trunk
              </span>
            )}
          </div>
          {port.alias ? <p className="mt-1 truncate text-[10.5px] text-ink-400">{port.alias}</p> : null}
        </div>

        {/* نمودار */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10.5px] text-ink-400">
              <Clock size={11} /> ۱ ساعت گذشته
            </span>
            <span className="flex items-center gap-3 text-[10.5px] text-ink-500">
              <span dir="ltr" className="num">
                ↓ {formatBitrate(port.rxBps)}
              </span>
              <span dir="ltr" className="num">
                ↑ {formatBitrate(port.txBps)}
              </span>
            </span>
          </div>
          <div className="mt-1">
            {!visible ? (
              <div className="h-[96px] rounded-soft bg-ink-50" aria-hidden />
            ) : down ? (
              <div className="flex h-[96px] flex-col items-center justify-center gap-1 rounded-soft border border-dashed border-ink-200 bg-ink-50/60 text-ink-400">
                <span className="text-[11px]">
                  {port.state === 'disabled' ? 'پورت از طرف مدیر غیرفعال است' : 'لینک قطع است — ترافیکی نیست'}
                </span>
                <span className="text-[10px] opacity-70">
                  {port.lastChangeAt ? `آخرین تغییر وضعیت ${fmtRelative(port.lastChangeAt)}` : '—'}
                </span>
              </div>
            ) : (
              <PortTrafficChart points={series?.points ?? []} height={96} />
            )}
          </div>
        </div>

        {/* ستون آمار */}
        <div className="grid w-full shrink-0 grid-cols-3 gap-2 border-t border-ink-100 pt-2 md:w-[210px] md:border-t-0 md:border-s md:pt-0 md:ps-3">
          <Stat label="MAC" value={faDigits(port.macCount)} hint="یادگرفته" />
          <Stat
            label="خطا"
            value={faDigits(port.errors)}
            hint={port.crcErrors ? `CRC ${faDigits(port.crcErrors)}` : 'بدون خطا'}
            danger={port.errors > 0}
          />
          <Stat
            label="PoE"
            value={port.poeWatts != null ? `${faDigits(port.poeWatts)}W` : '—'}
            hint={port.poeWatts != null ? 'تأمین' : 'بدون PoE'}
          />
          {port.flapCount > 0 ? (
            <div className="col-span-3 flex items-center gap-1.5 text-[10.5px] text-warning">
              <TriangleAlert size={11} /> نوسان لینک: {faDigits(port.flapCount)} بار
            </div>
          ) : (
            <div className="col-span-3 text-[10px] text-ink-400">
              آخرین تغییر: {port.lastChangeAt ? fmtRelative(port.lastChangeAt) : '—'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  danger = false,
}: {
  label: string;
  value: string;
  hint: string;
  danger?: boolean;
}) {
  return (
    <div>
      <p className="text-[10px] text-ink-400">{label}</p>
      <p className={`num text-[12.5px] font-semibold ${danger ? 'text-danger' : 'text-ink-700'}`}>{value}</p>
      <p className="truncate text-[9.5px] text-ink-400">{hint}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* جدول MAC                                                            */
/* ------------------------------------------------------------------ */

function MacTable({ detail }: { detail: NonNullable<ReturnType<typeof demoSwitchDetail>> }) {
  const [query, setQuery] = useState('');
  const [onlyDup, setOnlyDup] = useState(false);
  const entries = detail.macs;

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (onlyDup && !e.duplicate) return false;
      if (!needle) return true;
      return `${e.mac} ${e.vendor} ${e.portName} ${e.vlan}`.toLowerCase().includes(needle);
    });
  }, [entries, query, onlyDup]);

  if (!entries.length) {
    return (
      <EmptyState
        title="MAC یادگرفته‌شده‌ای نیست"
        description="هیچ پورتی ترافیک یا دستگاه شناخته‌شده ندارد."
        icon={<Table2 size={22} />}
      />
    );
  }

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="absolute top-1/2 right-3 -translate-y-1/2 text-ink-400" />
          <input
            className="field pr-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جست‌وجوی MAC، وندور یا پورت…"
            aria-label="جست‌وجوی MAC"
          />
        </div>
        <button
          type="button"
          onClick={() => setOnlyDup((v) => !v)}
          className={`chip border ${
            onlyDup ? 'border-red-200 bg-red-50 text-danger' : 'border-ink-200 bg-surface text-ink-500'
          }`}
        >
          <TriangleAlert size={12} /> فقط MAC تکراری
        </button>
        <span className="ms-auto text-[11px] text-ink-400">
          {faDigits(rows.length)} از {faDigits(entries.length)}
        </span>
      </div>
      <div className="overflow-auto border-t border-ink-100">
        <table className="table">
          <thead>
            <tr>
              <th>MAC</th>
              <th>پورت</th>
              <th>VLAN</th>
              <th>نوع</th>
              <th>وندور</th>
              <th>عمر</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 400).map((e) => (
              <tr key={`${e.mac}-${e.port}-${e.vlan}`} className={e.duplicate ? 'bg-red-50/50' : ''}>
                <td className="num text-[11.5px]" dir="ltr">
                  {e.mac}
                  {e.duplicate ? (
                    <Badge tone="red" className="ms-2">
                      تکراری
                    </Badge>
                  ) : null}
                </td>
                <td className="text-[11.5px]" dir="ltr">
                  {e.portName}
                </td>
                <td className="num text-[11.5px]">{faDigits(e.vlan)}</td>
                <td>
                  <Badge tone={e.type === 'static' ? 'brand' : 'ink'}>{e.type === 'static' ? 'ثابت' : 'پویا'}</Badge>
                </td>
                <td className="text-[11px] text-ink-500">{e.vendor}</td>
                <td className="text-[11px] text-ink-400">{faDigits(e.ageSec)}s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* رویدادها                                                            */
/* ------------------------------------------------------------------ */

const EVENT_META: Record<SwitchEvent['severity'], { tone: 'ink' | 'sun' | 'red'; color: string; label: string }> = {
  info: { tone: 'ink', color: '#64748b', label: 'اطلاع' },
  warning: { tone: 'sun', color: '#d97706', label: 'هشدار' },
  critical: { tone: 'red', color: '#dc2626', label: 'بحرانی' },
};

function EventsPanel({ events }: { events: SwitchEvent[] }) {
  return (
    <Card>
      <CardHeader
        title="رویدادهای اخیر"
        subtitle="تغییر وضعیت لینک، خطای شمارشی، فشار PoE و خطای پول"
        icon={<Activity size={16} />}
      />
      {events.length === 0 ? (
        <EmptyState
          title="رویدادی ثبت نشده"
          description="در بازهٔ نگه‌داری، هیچ تغییر مهمی دیده نشده است."
          icon={<CheckCircle2 size={22} />}
        />
      ) : (
        <ol className="relative mt-2 space-y-3 border-s border-ink-100 ps-4">
          {events.map((e) => {
            const meta = EVENT_META[e.severity];
            return (
              <li key={e.id} className="relative">
                <span
                  className="absolute -start-[21px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-surface"
                  style={{ background: meta.color }}
                  aria-hidden
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                  {e.port ? (
                    <span className="chip border-ink-200 bg-ink-50 text-ink-600" dir="ltr">
                      {e.port}
                    </span>
                  ) : null}
                  <span className="text-[11px] text-ink-400">{fmtRelative(e.at)}</span>
                  <span className="text-[10px] text-ink-300">{fmtDateTime(e.at)}</span>
                </div>
                <p className="mt-1 text-[12px] text-ink-700">{e.message}</p>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* سخت‌افزار                                                           */
/* ------------------------------------------------------------------ */

function SystemPanel({ detail }: { detail: NonNullable<ReturnType<typeof demoSwitchDetail>> }) {
  const s = detail.system;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card>
        <CardHeader title="شناسنامه" subtitle="از sysDescr، ENTITY-MIB و برد اصلی" icon={<Cpu size={16} />} />
        <dl className="mt-2 divide-y divide-ink-100 text-[12px]">
          <InfoRow label="sysName" value={s.sysName} ltr />
          <InfoRow label="sysObjectID" value={s.sysObjectId} ltr />
          <InfoRow label="مدل" value={detail.model} ltr />
          <InfoRow label="شمارهٔ سری" value={s.serial} ltr />
          <InfoRow label="نسخهٔ سخت‌افزار" value={s.hardware} ltr />
          <InfoRow label="فرم‌ور" value={s.firmware} ltr />
          <InfoRow label="Uptime" value={formatUptime(s.uptimeSec)} />
          <InfoRow label="روشن‌شدن" value={s.bootAt ? fmtDateTime(s.bootAt) : '—'} />
        </dl>
        <p className="mt-2 rounded-soft bg-ink-50 px-2.5 py-2 text-[10.5px] text-ink-400" dir="ltr">
          {s.sysDescr}
        </p>
      </Card>

      <Card>
        <CardHeader title="محیط و توان" subtitle="دما، منبع تغذیه و بودجهٔ PoE" icon={<Thermometer size={16} />} />
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Metric
            label="دما"
            value={formatTemp(s.tempC)}
            hint="سنسور داخلی"
            icon={<Thermometer size={15} />}
            color="#d97706"
          />
          <Metric
            label="PoE"
            value={`${faDigits(s.poeUsedW ?? 0)} / ${faDigits(s.poeBudgetW ?? 0)}W`}
            hint={
              s.poeBudgetW ? `${faDigits(Math.round(((s.poeUsedW ?? 0) / s.poeBudgetW) * 100))}٪ بودجه` : 'بدون PoE'
            }
            icon={<PlugZap size={15} />}
            color="#0ea5e9"
          />
          <Metric
            label="منبع تغذیه"
            value={s.psuStatus === 'ok' ? 'سالم' : 'افت'}
            hint={s.stackMembers > 1 ? 'استک دو عضوی' : 'تک منبع'}
            icon={<Router size={15} />}
            color={s.psuStatus === 'ok' ? '#16a34a' : '#dc2626'}
          />
          <Metric
            label="فن"
            value={s.fanStatus === 'ok' ? 'عادی' : 'خراب'}
            hint={`${faDigits(s.stackMembers)} عضو`}
            icon={<Network size={15} />}
            color={s.fanStatus === 'ok' ? '#16a34a' : '#dc2626'}
          />
        </div>
        {s.poeBudgetW ? (
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-[11px] text-ink-500">
              <span>مصرف PoE</span>
              <span className="num">{faDigits(Math.round(((s.poeUsedW ?? 0) / s.poeBudgetW) * 100))}٪</span>
            </div>
            <Progress
              value={((s.poeUsedW ?? 0) / s.poeBudgetW) * 100}
              color={(s.poeUsedW ?? 0) / s.poeBudgetW > 0.85 ? '#dc2626' : '#0ea5e9'}
              height={6}
            />
          </div>
        ) : null}
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-ink-100 pt-3 text-center">
          <SmallStat label="پورت کل" value={faDigits(detail.counts.total)} />
          <SmallStat label="مسی" value={faDigits(detail.ports.filter((p) => p.kind === 'copper').length)} />
          <SmallStat label="SFP" value={faDigits(detail.ports.filter((p) => p.kind === 'sfp').length)} />
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SNMP                                                                */
/* ------------------------------------------------------------------ */

function SnmpPanel({ detail }: { detail: NonNullable<ReturnType<typeof demoSwitchDetail>> }) {
  const s = detail.system;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="اعتبارنامهٔ SNMPv3"
          subtitle="فقط SNMPv3 — رمزها در خزانهٔ رمزگذاری‌شده نگه‌داری می‌شوند و هرگز نمایش داده نمی‌شوند"
          icon={<ShieldCheck size={16} />}
        />
        <dl className="mt-2 divide-y divide-ink-100 text-[12px]">
          <InfoRow label="کاربر" value={s.snmpUser} ltr />
          <InfoRow label="سطح امنیتی" value={s.snmpProfile} ltr />
          <InfoRow label="احراز هویت" value={s.snmpAuth} ltr />
          <InfoRow label="رمزنگاری" value={s.snmpPriv} ltr />
          <InfoRow label="آدرس مدیریت" value={s.mgmtIp} ltr />
          <InfoRow label="VLAN مدیریت" value={faDigits(s.mgmtVlan)} />
        </dl>
        <p className="mt-3 rounded-soft border border-ink-200 bg-ink-50 px-2.5 py-2 text-[10.5px] leading-relaxed text-ink-500">
          این ماژول فقط خواندنی است: هیچ SET، تغییر پورت یا ری‌استارت PoE انجام نمی‌شود. گذرواژه‌ها فقط برای ساخت
          درخواست پول استفاده می‌شوند و در پاسخ API بازگردانده نمی‌شوند.
        </p>
      </Card>

      <Card>
        <CardHeader title="زمان‌بندی پول" subtitle="تناوب، مهلت و تلاش مجدد" icon={<Clock size={16} />} />
        <dl className="mt-2 divide-y divide-ink-100 text-[12px]">
          <InfoRow label="تناوب پول" value={`${faDigits(s.pollIntervalSec)} ثانیه`} />
          <InfoRow label="مهلت پاسخ" value={`${faDigits(s.timeoutMs)} ms`} />
          <InfoRow label="تلاش مجدد" value={faDigits(s.retries)} />
          <InfoRow label="آخرین پول موفق" value={detail.lastPollAt ? fmtRelative(detail.lastPollAt) : '—'} />
          <InfoRow label="وضعیت داده" value={detail.stale ? 'کهنه — نیازمند بررسی' : 'تازه'} />
        </dl>
        <div className="mt-3 rounded-soft bg-ink-50 px-2.5 py-2 text-[10.5px] text-ink-500">
          اگر سوییچ بیش از سه دورهٔ پول پاسخ ندهد، داده «کهنه» علامت می‌خورد و هشدار باز می‌شود؛ مقادیر قبلی حذف
          نمی‌شوند تا روند قطعی قابل بررسی بماند.
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[10.5px]">
          <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
            IF-MIB
          </span>
          <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
            Q-BRIDGE-MIB
          </span>
          <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
            BRIDGE-MIB
          </span>
          <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
            POWER-ETHERNET-MIB
          </span>
          <span className="chip border-ink-200 bg-ink-50 text-ink-500" dir="ltr">
            CISCO-PROCESS-MIB
          </span>
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* اجزای کوچک                                                          */
/* ------------------------------------------------------------------ */

function Metric({
  label,
  value,
  hint,
  icon,
  color,
}: {
  label: string;
  value: string;
  hint: string;
  icon: ReactNode;
  color: string;
}) {
  return (
    <Card className="p-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-ink-500">{label}</span>
        <span style={{ color }} aria-hidden>
          {icon}
        </span>
      </div>
      <p className="num mt-1 text-base font-bold text-ink-800" dir="auto">
        {value}
      </p>
      <p className="mt-0.5 truncate text-[10px] text-ink-400" dir="auto">
        {hint}
      </p>
    </Card>
  );
}

function SmallStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="num text-sm font-semibold text-ink-700">{value}</p>
      <p className="text-[10px] text-ink-400">{label}</p>
    </div>
  );
}

function InfoRow({ label, value, ltr = false }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <dt className="shrink-0 text-ink-400">{label}</dt>
      <dd className={`truncate text-ink-700 ${ltr ? 'num text-left' : ''}`} dir={ltr ? 'ltr' : 'rtl'}>
        {value}
      </dd>
    </div>
  );
}

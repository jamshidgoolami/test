import { useMemo } from 'react';
import { PORT_STATE_ORDER, portStateMeta } from './shared';
import type { SwitchPort, SwitchPortState } from '@/lib/types';
import { faDigits } from '@/lib/format';

/**
 * نمای فیزیکی سوییچ (Faceplate)
 * ----------------------------------------------------------------
 * - کل بلوک `dir="ltr"` است تا پورت ۱ همیشه چپ‌ترین باشد، ولی صفحه راست‌به‌چپ
 *   می‌ماند؛ برچسب‌های لاتین (Gi1/0/1) هم دست‌نخورده نمایش داده می‌شوند.
 * - هر پورت یک `<button>` است، نه یک `div` با رنگ؛ هم با کلید و هم با صفحه‌خوان
 *   قابل انتخاب است و `aria-label` وضعیت را به‌صورت متنی می‌گوید.
 * - رنگ هرگز تنها حامل معنا نیست: نشانگر کوچک بالای پورت شکل و اندازهٔ متفاوت
 *   دارد و در جدول زیرش، وضعیت با متن تکرار می‌شود.
 */
export function Faceplate({
  ports,
  activePort,
  onSelect,
  memberCount = 1,
}: {
  ports: SwitchPort[];
  activePort?: number | null;
  onSelect?: (port: SwitchPort) => void;
  memberCount?: number;
}) {
  const byMember = useMemo(() => {
    const groups = new Map<number, { copper: SwitchPort[]; sfp: SwitchPort[] }>();
    for (const p of ports) {
      const g = groups.get(p.member) ?? { copper: [], sfp: [] };
      (p.kind === 'sfp' ? g.sfp : g.copper).push(p);
      groups.set(p.member, g);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [ports]);

  return (
    <div dir="ltr" className="overflow-hidden rounded-card border border-ink-800/40 bg-[#1b2432] shadow-inner">
      <div className="overflow-x-auto p-3 sm:p-4">
        <div className="min-w-[720px]">
          <div className="mb-2.5 flex items-center justify-between gap-3 px-0.5">
            <span className="text-[11px] font-semibold tracking-[0.18em] text-white/40 uppercase">Front panel</span>
            <span className="text-[11px] text-white/50">
              {faDigits(ports.length)} پورت · {faDigits(byMember.length)} عضو
            </span>
          </div>

          <div className="space-y-3">
            {byMember.map(([member, group]) => (
              <div key={member} className="rounded-soft border border-white/8 bg-[#232e3e] px-2.5 pt-2 pb-2.5 sm:px-3">
                {memberCount > 1 && (
                  <div className="mb-1.5 flex items-center gap-2 text-[10px] font-medium text-white/45">
                    <span className="rounded bg-white/8 px-1.5 py-0.5">Member {faDigits(member)}</span>
                    <span className="h-px flex-1 bg-white/8" />
                    <span className="text-white/45">{faDigits(group.copper.length)} مسی</span>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <PortRow ports={group.copper} activePort={activePort} onSelect={onSelect} />
                  {group.sfp.length > 0 && (
                    <>
                      <span className="mb-1 h-8 w-px shrink-0 bg-white/10" aria-hidden />
                      <PortRow ports={group.sfp} activePort={activePort} onSelect={onSelect} uplink />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-0.5" dir="rtl">
            <FaceplateLegend />
          </div>
        </div>
      </div>
    </div>
  );
}

function PortRow({
  ports,
  activePort,
  onSelect,
  uplink = false,
}: {
  ports: SwitchPort[];
  activePort?: number | null;
  onSelect?: (port: SwitchPort) => void;
  uplink?: boolean;
}) {
  // مسی‌ها ۲۴ ستون در هر سطر: سوییچ ۲۴ پورتی یک ردیف و ۴۸ پورتی دو ردیف
  // می‌شود؛ SFPها باریک‌تر و در یک ردیف کنارشان می‌نشینند.
  const columns = uplink ? 4 : 24;
  return (
    <div
      className={`grid gap-1 ${uplink ? 'shrink-0' : 'min-w-0 flex-1'}`}
      style={{
        gridTemplateColumns: uplink
          ? 'repeat(4, 34px)'
          : `repeat(${columns}, minmax(0, 1fr))`,
      }}
    >
      {ports.map((port) => (
        <PortCell key={port.index} port={port} active={activePort === port.index} onSelect={onSelect} uplink={uplink} />
      ))}
    </div>
  );
}

function PortCell({
  port,
  active,
  onSelect,
  uplink,
}: {
  port: SwitchPort;
  active: boolean;
  onSelect?: (port: SwitchPort) => void;
  uplink: boolean;
}) {
  const meta = portStateMeta(port.state);
  const interactive = Boolean(onSelect);

  return (
    <button
      type="button"
      onClick={() => onSelect?.(port)}
      disabled={!interactive}
      title={`${port.name} — ${meta.label}${port.speedMbps ? ` · ${port.speedMbps >= 1000 ? `${port.speedMbps / 1000}G` : `${port.speedMbps}M`}` : ''}`}
      aria-label={`${port.name}، ${meta.label}${port.alias ? `، ${port.alias}` : ''}`}
      aria-pressed={active}
      className={`group relative flex flex-col items-center gap-1 rounded-[5px] border p-1 transition
        ${interactive ? 'cursor-pointer hover:border-white/40 hover:bg-white/8' : 'cursor-default'}
        ${active ? 'border-white/70 bg-white/12 ring-2 ring-white/25' : 'border-white/10 bg-[#1b2432]'}
        ${uplink ? 'h-11' : 'h-9'}`}
    >
      <PortGlyph state={port.state} uplink={uplink} />
      <span className="text-[9px] leading-none font-medium text-white/60 tabular-nums">{faDigits(port.index)}</span>
    </button>
  );
}

/** شکل نشانگر پورت؛ فارغ از رنگ هم از هم قابل تفکیک‌اند */
function PortGlyph({ state, uplink }: { state: SwitchPortState; uplink: boolean }) {
  const meta = portStateMeta(state);
  const base = 'block transition-colors';
  const shape =
    state === 'active'
      ? `${base} h-2.5 w-3.5 rounded-[2px]`
      : state === 'idle'
        ? `${base} h-2.5 w-3.5 rounded-[2px] ring-1 ring-inset ring-white/45`
        : state === 'error'
          ? `${base} h-2.5 w-3.5 rotate-45 rounded-[1px]`
          : state === 'disabled'
            ? `${base} h-[3px] w-3.5 rounded-full opacity-70`
            : `${base} h-2.5 w-3.5 rounded-[2px] opacity-60`;

  return (
    <span className="relative mt-0.5 flex h-3 items-center">
      <span className={shape} style={{ background: meta.color }} aria-hidden />
      {state === 'active' && (
        <span
          className="absolute inset-0 animate-pulse rounded-[2px] opacity-40 blur-[3px]"
          style={{ background: meta.color }}
          aria-hidden
        />
      )}
      {uplink && (
        <span className="absolute -top-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-white/35" aria-hidden />
      )}
    </span>
  );
}

function FaceplateLegend() {
  return (
    <>
      {PORT_STATE_ORDER.map((s) => {
        const meta = portStateMeta(s);
        return (
          <span key={s} className="inline-flex items-center gap-1.5 text-[10.5px] text-white/55">
            <span className="h-2 w-2.5 rounded-[2px]" style={{ background: meta.color }} aria-hidden />
            {meta.short}
          </span>
        );
      })}
    </>
  );
}

import { type MouseEvent as ReactMouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { faDigits, fmtDuration } from '../lib/format';
import { clusterOutages, mergeGapForWidth, mergeSameState, outagePieces } from '../lib/uptime';

/*
 * صفحهٔ آزمایشی طراحی (بدون اتصال به API و بدون ورود به برنامه).
 * فقط نمودار «دسترس‌پذیری و وضعیت اتصال» با دادهٔ نمونه ساخته شده تا
 * تغییرات ظاهری سریع بررسی شود؛ این فایل بخشی از برنامه نیست.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const DAY_START = (() => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
})();

/** «اکنون» ساختگی تا نمونه همیشه یک روز نیمه‌تمام داشته باشد. */
const NOW = DAY_START + 18 * HOUR + 5 * MIN + 42_000;

const at = (h: number, m: number, s = 0) => DAY_START + h * HOUR + m * MIN + s * 1000;

/** باکت شمارش درصدها و سهم رنگ‌ها. */
const STEP = MIN;
/** ارتفاع هر نوار در نمای روزانه */
const LANE = 30;
/** قطعه‌ای (قطعی یا درز بازگشت) که از این عرض کمتر باشد، جدا کشیده نمی‌شود. */
const MIN_PIECE_PX = 2;
/** عرض تقریبی نوار، پیش از اندازه‌گیری واقعی */
const TRACK_FALLBACK_PX = 720;
/** کمینهٔ سهم یک رنگ در خانهٔ روز (درصد) تا رنگ‌های نازک هم دیده شوند. */
const MIN_SLICE_PCT = 6;
/** کوتاه‌ترین بازهٔ نمای دقیق (بیشترین بزرگ‌نمایی). */
const ZOOM_MIN_SPAN = 5 * MIN;
/** بلندترین بازهٔ نمای دقیق: یک روز کامل، یعنی کمترین بزرگ‌نمایی. */
const ZOOM_MAX_SPAN = DAY;
/** بازهٔ پیش‌فرض وقتی روی یک نوار کلیک می‌شود. */
const ZOOM_OPEN_SPAN = HOUR;

/* ------------------------------- دادهٔ نمونه ------------------------------- */

interface SampleOutage {
  id: string;
  startedAt: number;
  endedAt: number;
  cause: string;
}

/** فقط قطعی‌های ثبت‌شده و بسته؛ لبهٔ تخمینی و قطعیِ در جریان در نمودار نیست. */
const OUTAGES: SampleOutage[] = [
  { id: 'a', startedAt: at(2, 14, 32), endedAt: at(2, 21, 10), cause: 'قطع برق' },
  { id: 'b', startedAt: at(7, 45, 0), endedAt: at(7, 47, 30), cause: 'بازنشانی سوئیچ' },
  { id: 'f', startedAt: at(9, 12, 0), endedAt: at(9, 12, 20), cause: 'لرزش بسته' },
  { id: 'g', startedAt: at(9, 12, 40), endedAt: at(9, 13, 5), cause: 'لرزش بسته' },
  // لرزش پیوسته: هشت قطعی کوتاه که فاصلهٔ هر کدام با بعدی کمتر از یک دقیقه است
  { id: 'h1', startedAt: at(9, 40, 0), endedAt: at(9, 40, 22), cause: 'لرزش بسته' },
  { id: 'h2', startedAt: at(9, 41, 5), endedAt: at(9, 41, 28), cause: 'لرزش بسته' },
  { id: 'h3', startedAt: at(9, 42, 10), endedAt: at(9, 42, 35), cause: 'لرزش بسته' },
  { id: 'h4', startedAt: at(9, 43, 0), endedAt: at(9, 43, 18), cause: 'لرزش بسته' },
  { id: 'h5', startedAt: at(9, 44, 2), endedAt: at(9, 44, 25), cause: 'لرزش بسته' },
  { id: 'h6', startedAt: at(9, 45, 0), endedAt: at(9, 45, 22), cause: 'لرزش بسته' },
  { id: 'h7', startedAt: at(9, 46, 5), endedAt: at(9, 46, 30), cause: 'لرزش بسته' },
  { id: 'h8', startedAt: at(9, 47, 0), endedAt: at(9, 47, 20), cause: 'لرزش بسته' },
  { id: 'c', startedAt: at(11, 2, 15), endedAt: at(11, 2, 55), cause: 'افت بسته' },
  { id: 'd', startedAt: at(12, 31, 0), endedAt: at(13, 6, 20), cause: 'قطع فیبر' },
  { id: 'e', startedAt: at(16, 58, 10), endedAt: at(17, 1, 5), cause: 'نوسان برق' },
];

/** بازه‌های کندی شبکه (نارنجی) برای اینکه نوار وضعیت یک‌دست سبز نباشد. */
const SLOW_SPANS = [
  { from: at(8, 50), to: at(9, 36) },
  { from: at(13, 6), to: at(13, 52) },
  { from: at(15, 18), to: at(15, 33) },
];

const CAUSES = ['قطع برق', 'افت بسته', 'نوسان برق', 'بازنشانی سوئیچ', 'قطع فیبر', 'لرزش بسته'];

const STATE_COLORS = { up: '#22c55e', warn: '#f59e0b', down: '#ef4444' } as const;
type State = keyof typeof STATE_COLORS;

interface Span {
  from: number;
  to: number;
}

interface DayModel {
  dayStart: number;
  /** انتهای دادهٔ موجود (برای امروز، لحظهٔ NOW) */
  end: number;
  span: number;
  outages: SampleOutage[];
  slow: Span[];
  downSpans: Span[];
  slowSpans: Span[];
  downMs: number;
  warnMs: number;
  upMs: number;
  uptime: number;
  events: number;
  isToday: boolean;
}

/* ------------------------------ محاسبات پایه ------------------------------ */

function overlapMs(spans: Span[], from: number, to: number): number {
  let sum = 0;
  for (const span of spans) {
    const start = Math.max(from, span.from);
    const end = Math.min(to, span.to);
    if (end > start) sum += end - start;
  }
  return sum;
}

function seededRand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

/** قطعی‌های ساختگی یک روز گذشته؛ با seed ثابت تا هر بار همان روز همان شکل باشد. */
function pastOutages(dayStart: number, seed: number): SampleOutage[] {
  const rand = seededRand(seed * 7919 + 13);
  const roll = rand();
  const events = roll > 0.45 ? 1 + Math.floor(rand() * 3) : 0;
  const heavy = roll > 0.9;
  const list: SampleOutage[] = [];

  for (let k = 0; k < events; k += 1) {
    const startedAt = dayStart + Math.floor(rand() * 1380) * MIN + Math.floor(rand() * 60) * 1000;
    const lengthMs =
      heavy && k === 0 ? (12 + Math.floor(rand() * 46)) * MIN : (20 + Math.floor(rand() * 200)) * 1000;
    list.push({
      id: `p${seed}-${k}`,
      startedAt,
      endedAt: Math.min(startedAt + lengthMs, dayStart + DAY),
      cause: CAUSES[Math.floor(rand() * CAUSES.length)],
    });
  }

  return list;
}

/** بازه‌های کندی ساختگی یک روز گذشته. */
function pastSlow(dayStart: number, seed: number): Span[] {
  const rand = seededRand(seed * 104729 + 7);
  const count = rand() > 0.4 ? 1 + Math.floor(rand() * 2) : 0;
  const list: Span[] = [];

  for (let k = 0; k < count; k += 1) {
    const from = dayStart + Math.floor(rand() * 1320) * MIN;
    list.push({ from, to: from + (10 + Math.floor(rand() * 40)) * MIN });
  }

  return list;
}

/** یک روز کامل: رکوردهای قطعی، بازه‌های کندی و درصدهای سه وضعیت. */
function buildDay(dayStart: number, outages: SampleOutage[], slow: Span[]): DayModel {
  const end = Math.min(dayStart + DAY, NOW);
  const span = Math.max(0, end - dayStart);
  const downSpans = outages
    .map((o) => ({ from: Math.max(o.startedAt, dayStart), to: Math.min(o.endedAt, end) }))
    .filter((s) => s.to > s.from);
  const slowSpans = slow
    .map((s) => ({ from: Math.max(s.from, dayStart), to: Math.min(s.to, end) }))
    .filter((s) => s.to > s.from);

  // درصد سه وضعیت با نمونه‌برداری دقیقه‌ای؛ قطعی بر کندی اولویت دارد.
  let downMs = 0;
  let warnMs = 0;
  for (let t = dayStart; t < end; t += MIN) {
    const to = Math.min(t + MIN, end);
    if (overlapMs(downSpans, t, to) > 0) downMs += to - t;
    else if (overlapMs(slowSpans, t, to) > 0) warnMs += to - t;
  }

  const upMs = Math.max(0, span - downMs - warnMs);

  return {
    dayStart,
    end,
    span,
    outages,
    slow,
    downSpans,
    slowSpans,
    downMs,
    warnMs,
    upMs,
    uptime: span ? 100 * (1 - downMs / span) : 100,
    events: outages.length,
    isToday: dayStart === DAY_START,
  };
}

function dayStartOf(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function nextDayStart(ts: number): number {
  const d = new Date(ts);
  d.setDate(d.getDate() + 1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** فاصلهٔ روز تا امروز؛ همان seed دادهٔ نمونه تا تقویم و نوارها یک داده نشان دهند. */
const seedOf = (dayStart: number) => Math.round((DAY_START - dayStart) / DAY);

const DAY_CACHE = new Map<number, DayModel>();

/**
 * مدل هر روز؛ با seed ثابت ساخته و نگه داشته می‌شود تا جابه‌جایی در زمان به
 * روزهای خیلی دور هم بی‌پایان ادامه پیدا کند.
 */
function dayModelAt(dayStart: number): DayModel {
  const cached = DAY_CACHE.get(dayStart);
  if (cached) return cached;

  const seed = Math.abs(seedOf(dayStart));
  const model =
    seed === 0
      ? buildDay(dayStart, OUTAGES, SLOW_SPANS)
      : buildDay(dayStart, pastOutages(dayStart, seed), pastSlow(dayStart, seed));

  DAY_CACHE.set(dayStart, model);
  return model;
}

/** ۳۰ روز گذشته؛ روز آخر همان امروز با دادهٔ ثابت نمونه است. */
const CALENDAR_DAYS = 30;

function buildDays(): DayModel[] {
  const list: DayModel[] = [];
  for (let i = CALENDAR_DAYS - 1; i >= 0; i -= 1) {
    const d = new Date(DAY_START);
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    list.push(dayModelAt(d.getTime()));
  }
  return list;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const clock = (ts: number) => faDigits(`${pad2(new Date(ts).getHours())}:${pad2(new Date(ts).getMinutes())}`);
const clockSec = (ts: number) => {
  const d = new Date(ts);
  return faDigits(`${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`);
};
const shortDur = (ms: number) => fmtDuration(ms / 1000, 'short');

const DAY_LABEL = (ts: number) =>
  new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'long' }).format(ts);
const LONG_DATE = new Intl.DateTimeFormat('fa-IR', { weekday: 'long', day: 'numeric', month: 'long' });
const WEEKDAY_SHORT = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];

function stateOf(uptime: number): State {
  if (uptime >= 99.5) return 'up';
  if (uptime >= 95) return 'warn';
  return 'down';
}

/* ------------------------------ محاسبات نما ------------------------------ */

interface WindowModel {
  from: number;
  to: number;
  span: number;
  /** انتهای دادهٔ موجود در پنجره (برای پنجرهٔ امروز، لحظهٔ NOW) */
  end: number;
  availability: number | null;
  /** نوار پایه فقط سالم/کندی است؛ قرمزیِ قطعی از لایهٔ دقیق رویدادها می‌آید. */
  runs: { from: number; to: number; state: 'up' | 'warn' }[];
  outages: SampleOutage[];
  downSpans: Span[];
  slowSpans: Span[];
  future: boolean;
  nowIn: boolean;
}

/**
 * پنجرهٔ نمایشی دلخواه (از چهار ساعت تا یک روز، حتی روی مرز دو روز).
 * قطعی‌ها با زمان دقیق بریده می‌شوند تا لایهٔ خوشه‌ها ثانیه‌ای رسم شود.
 */
function buildWindow(from: number, to: number): WindowModel {
  const span = Math.max(0, to - from);
  const end = Math.min(to, NOW);
  const future = from >= end;

  const days: DayModel[] = [];
  for (let s = dayStartOf(from); s < to; s = nextDayStart(s)) days.push(dayModelAt(s));

  const clip = (item: Span) => ({ from: Math.max(item.from, from), to: Math.min(item.to, end) });
  const downSpans = future ? [] : days.flatMap((d) => d.downSpans.map(clip)).filter((s) => s.to > s.from);
  const slowSpans = future ? [] : days.flatMap((d) => d.slowSpans.map(clip)).filter((s) => s.to > s.from);
  const outages = future
    ? []
    : days.flatMap((d) => d.outages).filter((o) => o.endedAt > from && o.startedAt < end);

  // پایه: سبز، به‌جز بازه‌های کندی؛ قطعی با لایهٔ خوشه‌ها روی آن کشیده می‌شود.
  const runs = future
    ? []
    : mergeSameState<'up' | 'warn'>([
        { from, to: end, state: 'up' },
        ...slowSpans.map((item) => ({ ...item, state: 'warn' as const })),
      ]);

  let covered = 0;
  let downMs = 0;
  for (let t = from; t < end; t += STEP) {
    const cellEnd = Math.min(t + STEP, end);
    covered += cellEnd - t;
    downMs += overlapMs(downSpans, t, cellEnd);
  }

  return {
    from,
    to,
    span,
    end,
    availability: covered ? 100 * (1 - downMs / covered) : null,
    runs,
    outages,
    downSpans,
    slowSpans,
    future,
    nowIn: NOW >= from && NOW < to,
  };
}

/* --------------------------------- انواع --------------------------------- */

interface Tip {
  x: number;
  y: number;
  /** لحظهٔ زیر نشانگر؛ روی نوارها فقط همین نمایش داده می‌شود. */
  title: string;
  status?: string;
  color?: string;
  duration?: string;
  cause?: string;
  causeLabel?: string;
  note?: string;
}

/** ترکیب سه رنگ وضعیت در یک خانهٔ روز، به نسبت مدت هر وضعیت در آن روز. */
function mixBackground(upPct: number, warnPct: number, downPct: number): string {
  const parts = [
    { pct: upPct, color: STATE_COLORS.up },
    { pct: warnPct, color: STATE_COLORS.warn },
    { pct: downPct, color: STATE_COLORS.down },
  ].filter((part) => part.pct > 0);

  if (!parts.length) return STATE_COLORS.up;
  if (parts.length === 1) return parts[0].color;

  // هیچ رنگ موجودی ناپدید نشود: سهم‌های بسیار نازک تا همین حد بزرگ می‌شوند.
  const weights = parts.map((part) => Math.max(part.pct, MIN_SLICE_PCT));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let acc = 0;
  const stops = parts.map((part, i) => {
    const from = (acc / total) * 100;
    acc += weights[i];
    return `${part.color} ${from.toFixed(2)}% ${((acc / total) * 100).toFixed(2)}%`;
  });

  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/* ------------------------------- کامپوننت ------------------------------- */

export function UptimeMock() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [tab, setTab] = useState<'day' | 'month'>('day');
  /** پنجرهٔ نمای دقیق؛ null یعنی نمای روزانه. */
  const [zoom, setZoom] = useState<{ from: number; to: number } | null>(null);
  const [selectedDay, setSelectedDay] = useState(DAY_START);

  const zoomBoxRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ from: number; to: number } | null>(null);

  const days = useMemo(() => buildDays(), []);
  const today = days[days.length - 1];
  const day = useMemo(
    () => days.find((item) => item.dayStart === selectedDay) ?? days[days.length - 1],
    [days, selectedDay]
  );

  const dayRows = useMemo(
    () =>
      Array.from({ length: 6 }, (_, i) =>
        buildWindow(day.dayStart + i * 4 * HOUR, day.dayStart + (i + 1) * 4 * HOUR)
      ),
    [day]
  );
  const zoomModel = useMemo(() => (zoom ? buildWindow(zoom.from, zoom.to) : null), [zoom]);

  /** پنجرهٔ زوم را در بازهٔ مجاز (۵ دقیقه تا یک روز) و پیش از «اکنون» نگه می‌دارد. */
  const clampWindow = (from: number, span: number) => {
    const width = Math.min(ZOOM_MAX_SPAN, Math.max(ZOOM_MIN_SPAN, span));
    let start = Math.round(from / 1000) * 1000;
    if (start + width > NOW) start = Math.round((NOW - width) / 1000) * 1000;
    return { from: start, to: start + width };
  };

  // چرخ ماوس روی نمودار، زوم افقی است؛ لنگر، همان لحظهٔ زیر نشانگر می‌ماند.
  useEffect(() => {
    const el = zoomBoxRef.current;
    if (!el || !zoom) return;

    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return; // اسکرول افقی طبیعی
      event.preventDefault();

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const span = zoom.to - zoom.from;
      const anchor = zoom.from + ratio * span;
      const next = Math.min(ZOOM_MAX_SPAN, Math.max(ZOOM_MIN_SPAN, span * Math.exp(event.deltaY * 0.0018)));

      let start = Math.round((anchor - ratio * next) / 1000) * 1000;
      if (start + next > NOW) start = Math.round((NOW - next) / 1000) * 1000;
      if (start === zoom.from && next === span) return;
      setZoom({ from: start, to: start + next });
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  /** نگه‌داشتن کلیک و کشیدن: جابه‌جایی بی‌پایان در زمان (تا «اکنون»). */
  const beginPan = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!zoom || event.button !== 0) return;
    event.preventDefault();
    setTip(null);

    const width = event.currentTarget.getBoundingClientRect().width || 1;
    const startX = event.clientX;
    panRef.current = { from: zoom.from, to: zoom.to };

    const onMove = (move: MouseEvent) => {
      const base = panRef.current;
      if (!base) return;
      const span = base.to - base.from;
      setZoom(clampWindow(base.from - ((move.clientX - startX) / width) * span, span));
    };
    const onUp = () => {
      panRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const panWindow = (dir: number) => {
    if (!zoom) return;
    const span = zoom.to - zoom.from;
    setZoom(clampWindow(zoom.from + dir * span * 0.7, span));
  };

  const showTip = (event: ReactMouseEvent<HTMLElement>, data: Omit<Tip, 'x' | 'y'>) => {
    if (panRef.current) return; // وسط کشیدن، تولتیپ مزاحم است
    const half = data.status == null ? 54 : 118;
    setTip({
      ...data,
      x: Math.min(window.innerWidth - half, Math.max(half, event.clientX)),
      y: Math.max(8, event.clientY),
    });
  };

  const dayTip = (model: DayModel): Omit<Tip, 'x' | 'y'> => {
    const pctOf = (ms: number) => (model.span ? (ms / model.span) * 100 : 0);
    return {
      title: LONG_DATE.format(model.dayStart),
      status: `${faDigits(model.uptime.toFixed(2))}٪ دسترس‌پذیری`,
      color: STATE_COLORS[stateOf(model.uptime)],
      duration: model.downMs ? shortDur(model.downMs) : '—',
      cause: model.events ? `${faDigits(model.events)} رویداد قطعی` : 'بدون رویداد',
      causeLabel: 'رویدادها',
      note: `سالم ${faDigits(pctOf(model.upMs).toFixed(1))}٪ · کندی ${faDigits(pctOf(model.warnMs).toFixed(1))}٪ · قطع ${faDigits(
        pctOf(model.downMs).toFixed(1)
      )}٪`,
    };
  };

  const startZoom = (t: number) => {
    // پنجره روی همان لحظه باز می‌شود؛ تراز هم با ساعت محلی است، نه مرز ساعت UTC.
    setZoom(clampWindow(t - ZOOM_OPEN_SPAN / 2, ZOOM_OPEN_SPAN));
    setTip(null);
  };

  const openDay = (model: DayModel) => {
    setSelectedDay(model.dayStart);
    setTab('day');
    setZoom(null);
    setTip(null);
    setActive(null);
  };

  const uptime = day.uptime;

  return (
    <div className="min-h-dvh px-4 py-8 text-ink-800">
      <div
        className="mx-auto w-full max-w-[1040px] rounded-card border border-ink-200 bg-surface p-5 shadow-card"
        onMouseLeave={() => {
          setTip(null);
          setActive(null);
        }}
      >
        {/* سرصفحهٔ نمودار */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-soft bg-brand-50 text-accent">
              <Activity size={17} />
            </span>
            <div>
              <h1 className="text-[14px] font-semibold text-ink-800">دسترس‌پذیری و وضعیت اتصال</h1>
              <p className="mt-0.5 text-[10.5px] text-ink-500">
                Core-SW-01 ·{' '}
                {tab === 'day'
                  ? `${DAY_LABEL(day.dayStart)} · نمای روزانه`
                  : `۳۰ روز گذشته تا ${DAY_LABEL(today.dayStart)} · تقویم روزها`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="chip border-ink-200 bg-ink-50 text-ink-600">
              <span className="num">{faDigits(uptime.toFixed(1))}٪</span>
              دسترس‌پذیری
            </span>
            <span className="chip border-sun-200 bg-sun-50 text-warning">
              <span className="num">{faDigits(day.events)}</span>
              رویداد
            </span>
            {!day.isToday ? (
              <button
                type="button"
                onClick={() => setSelectedDay(DAY_START)}
                className="chip border-brand-200 bg-brand-50 text-accent hover:bg-brand-100"
              >
                امروز
              </button>
            ) : null}
          </div>
        </div>

        {/* تب‌ها */}
        <div className="mt-3 inline-flex items-center gap-0.5 rounded-pill bg-ink-100 p-0.5">
          {(
            [
              ['day', 'روزانه'],
              ['month', '۳۰ روز'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setZoom(null);
                setTip(null);
              }}
              className={`rounded-pill px-3 py-1 text-[10.5px] transition-colors ${
                tab === key ? 'bg-surface font-medium text-ink-800 shadow-sm' : 'text-ink-500 hover:text-ink-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'day' ? (
          <>
            {zoomModel == null ? (
              <div className="mt-3">
                <div className="flex items-center gap-3">
                  <span className="w-[92px] shrink-0 text-center text-[9px] text-ink-400">ساعت</span>
                  <div className="mx-[3px] flex flex-1 items-center justify-between text-[9.5px] text-ink-500" dir="ltr">
                    {[0, 1, 2, 3, 4].map((h) => (
                      <span key={h} className="num whitespace-nowrap">
                        {faDigits(`${pad2(h)}:۰۰`)}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-1 flex gap-3">
                  {/* برچسب هر نوار: بازهٔ ۴ ساعته و درصد دسترس‌پذیری همان بازه */}
                  <div className="flex w-[92px] shrink-0 flex-col gap-[2px]">
                    {dayRows.map((row) => (
                      <div
                        key={row.from}
                        className={`flex flex-col justify-center text-right ${row.future ? 'opacity-45' : ''}`}
                        style={{ height: LANE }}
                      >
                        <span className="num text-[11px] font-medium text-ink-700" dir="ltr">
                          {clock(row.from)}–{clock(row.to)}
                        </span>
                        <span className="num mt-0.5 text-[9px] text-ink-400" dir="ltr">
                          {row.availability == null ? '—' : `${faDigits(row.availability.toFixed(2))}٪`}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* نوارهای پیوستهٔ روی‌هم (الگوی state timeline) */}
                  <div className="flex min-w-0 flex-1 flex-col gap-[2px] rounded-[4px] bg-surface p-[2px] ring-1 ring-ink-200/80">
                    {dayRows.map((row) => (
                      <Lane
                        key={row.from}
                        model={row}
                        height={LANE}
                        onTip={showTip}
                        onClear={() => setTip(null)}
                        onZoom={row.future ? undefined : startZoom}
                      />
                    ))}
                  </div>
                </div>

                <p className="mt-1.5 text-[9.5px] text-ink-400">
                  نشانگر را روی هر نقطه از نوار ببرید تا زمان همان لحظه شناور نمایش داده شود؛ برای دیدن جزئیات
                  دقیقه‌به‌دقیقهٔ هر ساعت، روی نوار کلیک کنید.
                </p>
              </div>
            ) : (
              <div className="mt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setZoom(null)}
                      className="chip border-ink-200 bg-ink-50 text-ink-600 hover:bg-ink-100"
                    >
                      <ArrowRight size={12} />
                      بازگشت به نمای روزانه
                    </button>
                    <span className="num text-[10.5px] text-ink-600" dir="ltr">
                      {clock(zoomModel.from)}–{clock(zoomModel.to)}
                    </span>
                    {dayStartOf(zoomModel.from) !== dayStartOf(zoomModel.to - 1) ? (
                      <span className="text-[9.5px] text-ink-400">
                        {DAY_LABEL(zoomModel.from)} تا {DAY_LABEL(zoomModel.to)}
                      </span>
                    ) : null}
                    <span className="num text-[10px] text-ink-400" dir="ltr">
                      {zoomModel.availability == null ? '—' : `${faDigits(zoomModel.availability.toFixed(2))}٪`}
                    </span>
                  </div>

                  <div className="flex items-center gap-1" dir="ltr">
                    <button
                      type="button"
                      aria-label="بازهٔ قبل"
                      onClick={() => panWindow(-1)}
                      className="grid h-6 w-6 place-items-center rounded-soft border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-50"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="بازهٔ بعد"
                      onClick={() => panWindow(1)}
                      disabled={zoomModel.to >= NOW - 1000}
                      className="grid h-6 w-6 place-items-center rounded-soft border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-50 disabled:opacity-35"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>

                {/* قاب بزرگ‌نمایی: چرخ ماوس = زوم، کشیدن = جابه‌جایی در زمان */}
                <div
                  ref={zoomBoxRef}
                  dir="ltr"
                  onMouseDown={beginPan}
                  className="mt-2.5 cursor-grab select-none active:cursor-grabbing"
                >
                  <div className="flex items-center justify-between text-[9.5px] text-ink-500">
                    {Array.from({ length: 7 }, (_, i) => (
                      <span key={i} className="num whitespace-nowrap">
                        {(zoomModel.span < 10 * MIN ? clockSec : clock)(
                          zoomModel.from + (i * zoomModel.span) / 6
                        )}
                      </span>
                    ))}
                  </div>

                  <div className="mt-1 rounded-[4px] bg-surface p-[2px] ring-1 ring-ink-200/80">
                    <Lane
                      model={zoomModel}
                      height={84}
                      onTip={showTip}
                      onClear={() => setTip(null)}
                    />
                  </div>
                </div>

                <p className="mt-1.5 text-[9.5px] text-ink-400">
                  با چرخ ماوس روی نمودار زوم کنید (بیشترین بازه: یک روز کامل) و با نگه‌داشتن کلیک و کشیدن به چپ
                  یا راست، در زمان جابه‌جا شوید. هر نقطه با دقت ثانیه نمایش داده می‌شود.
                </p>
              </div>
            )}

            {/* راهنما */}
            <div className="mt-3 border-t border-ink-100 pt-2.5">
              <p className="text-[9.5px] text-ink-400">
                هر نوار یک بازهٔ ۴ ساعته است؛ عدد کنار آن، دسترس‌پذیری همان بازه است. درز بازگشتی که روی صفحه به
                ۲ پیکسل نمی‌رسد جدا کشیده نمی‌شود؛ آن خوشه با بافت راه‌راه و تعداد رویداد نشان داده می‌شود.
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] text-ink-500">
                {(
                  [
                    ['up', 'سالم'],
                    ['warn', 'کندی'],
                    ['down', 'قطع'],
                  ] as [State, string][]
                ).map(([state, label]) => (
                  <span key={state} className="inline-flex items-center gap-1.5">
                    <span className="h-[3px] w-4 rounded-full" style={{ background: STATE_COLORS[state] }} />
                    {label}
                  </span>
                ))}
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-[3px] w-4 rounded-full"
                    style={{ background: 'repeating-linear-gradient(to right, #dc2626 0 3px, #22c55e 3px 4px)' }}
                  />
                  لرزش (چند قطعی کوتاه)
                </span>
              </div>
            </div>

            {/* دفتر رویدادها */}
            <div className="mt-4 overflow-hidden rounded-soft border border-ink-200">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 bg-ink-50/70 px-3 py-2">
                <p className="text-[11.5px] font-semibold text-ink-700">دفتر رویدادها</p>
                <p className="text-[9.5px] text-ink-400">زمان قطع و وصل با دقت ثانیه</p>
              </div>

              <div className="grid grid-cols-[minmax(0,1.6fr)_1.15fr_1.15fr_74px] items-center gap-2 border-b border-ink-100 px-3 py-1.5 text-[9px] text-ink-400">
                <span>رخداد</span>
                <span>قطع</span>
                <span>وصل</span>
                <span className="justify-self-end">مدت</span>
              </div>

              <div className="divide-y divide-ink-100">
                {day.outages.length ? (
                  day.outages.map((o) => (
                    <div
                      key={o.id}
                      className={`grid grid-cols-[minmax(0,1.6fr)_1.15fr_1.15fr_74px] items-center gap-2 px-3 py-2 text-[10.5px] transition-colors ${
                        active === o.id ? 'bg-brand-50/60' : ''
                      }`}
                      onMouseEnter={() => setActive(o.id)}
                      onMouseLeave={() => setActive(null)}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-red-600" />
                        <span className="truncate text-ink-700">{o.cause}</span>
                      </div>

                      <span className="flex items-center gap-1 text-ink-700">
                        <Marker dir="down" color="#dc2626" />
                        <span className="num" dir="ltr">
                          {clockSec(o.startedAt)}
                        </span>
                      </span>

                      <span className="flex items-center gap-1 text-ink-700">
                        <Marker dir="up" color="#059669" />
                        <span className="num" dir="ltr">
                          {clockSec(o.endedAt)}
                        </span>
                      </span>

                      <span
                        className="num justify-self-end rounded-pill bg-ink-100 px-1.5 py-0.5 text-[9.5px] font-medium text-ink-600"
                        dir="ltr"
                      >
                        {shortDur(o.endedAt - o.startedAt)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="px-3 py-4 text-center text-[10.5px] text-ink-400">در این روز قطعی ثبت نشده است.</p>
                )}
              </div>
            </div>
          </>
        ) : (
          /* ------------------------- تقویم ماه (Statuspage) ------------------------- */
          <div className="mt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-[11.5px] font-medium text-ink-700">
                ۳۰ روز گذشته تا {DAY_LABEL(today.dayStart)}
              </p>
              <span className="num text-[10px] text-ink-500">
                {faDigits(
                  (days.reduce((sum, item) => sum + item.uptime, 0) / days.length).toFixed(2)
                )}
                ٪ دسترس‌پذیری
              </span>
            </div>

            <div className="mt-2 grid grid-cols-7 gap-1.5">
              {WEEKDAY_SHORT.map((label) => (
                <span key={label} className="text-center text-[9px] text-ink-400">
                  {label}
                </span>
              ))}

              {Array.from({ length: (new Date(days[0].dayStart).getDay() + 1) % 7 }, (_, i) => (
                <span key={`lead-${i}`} className="h-[38px] rounded-[4px] bg-ink-50" />
              ))}

              {days.map((model) => {
                const pctOf = (ms: number) => (model.span ? (ms / model.span) * 100 : 0);
                const selected = model.dayStart === day.dayStart;
                return (
                  <button
                    key={model.dayStart}
                    type="button"
                    onClick={() => openDay(model)}
                    onMouseEnter={(event) => showTip(event, dayTip(model))}
                    onMouseLeave={() => setTip(null)}
                    aria-label={`${LONG_DATE.format(model.dayStart)} — ${faDigits(model.uptime.toFixed(2))}٪`}
                    className={`relative h-[38px] rounded-[4px] text-[9.5px] font-medium transition-transform hover:scale-[1.03] ${
                      selected ? 'ring-2 ring-ink-700 ring-offset-1' : 'ring-2 ring-transparent hover:ring-ink-300'
                    }`}
                    style={{
                      background: mixBackground(pctOf(model.upMs), pctOf(model.warnMs), pctOf(model.downMs)),
                    }}
                  >
                    <span
                      className="num absolute top-1 end-1.5 text-white"
                      dir="ltr"
                      style={{ textShadow: '0 1px 2px rgba(15,23,42,0.45)' }}
                    >
                      {faDigits(new Date(model.dayStart).getDate())}
                    </span>
                    {model.events > 0 ? (
                      <span
                        className="num absolute bottom-0.5 start-1.5 rounded-pill bg-black/25 px-1 text-[8px] font-medium text-white"
                        dir="ltr"
                      >
                        {faDigits(model.events)}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-ink-100 pt-2.5 text-[10px] text-ink-500">
              {(
                [
                  ['up', 'سالم'],
                  ['warn', 'کندی'],
                  ['down', 'قطع'],
                ] as [State, string][]
              ).map(([state, label]) => (
                <span key={state} className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: STATE_COLORS[state] }} />
                  {label}
                </span>
              ))}
            </div>

            <p className="mt-2 text-[9.5px] leading-relaxed text-ink-400">
              سهم هر رنگ در خانهٔ هر روز، برابر مدت همان وضعیت در آن روز است (رنگ‌های بسیار نازک برای دیده شدن
              دست‌کم ۶٪ خانه را می‌گیرند). برای دیدن جزئیات، نشانگر را روی خانه ببرید و برای رفتن به آن روز، روی
              آن کلیک کنید.
            </p>
          </div>
        )}
      </div>

      {tip ? createPortal(<TipCard tip={tip} />, document.body) : null}
    </div>
  );
}

/* ------------------------------- اجزای کوچک ------------------------------- */

/** یک نوار: قطعات هم‌وضعیت ادغام‌شده + قطعهٔ قطعیِ دقیق روی آن. */
function Lane({
  model,
  height,
  onTip,
  onClear,
  onZoom,
}: {
  model: WindowModel;
  height: number;
  onTip: (event: ReactMouseEvent<HTMLElement>, tip: Omit<Tip, 'x' | 'y'>) => void;
  onClear: () => void;
  onZoom?: (t: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);

  // آستانهٔ ادغام از عرض واقعی نوار می‌آید، نه از یک عدد ثابت زمانی؛ با
  // بزرگ‌نمایی خودکار دقیق‌تر می‌شود.
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => setTrackWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const width = trackWidth || TRACK_FALLBACK_PX;
  const pct = (t: number) => ((t - model.from) / model.span) * 100;
  const px = (ms: number) => (ms / model.span) * width;

  const clusters = useMemo(() => {
    const gapMs = mergeGapForWidth(MIN_PIECE_PX, model.span, width);
    return clusterOutages(model.outages, model.end, gapMs)
      .map((cluster) => ({
        cluster,
        from: Math.max(cluster.from, model.from),
        to: Math.min(cluster.to, model.to, model.end),
      }))
      .filter((item) => item.to > item.from);
  }, [model, width]);

  /** چیزی که زیر نشانگر است، فقط زمان همان لحظه. */
  const handleMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (model.future) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const t = Math.floor((model.from + ratio * model.span) / 1000) * 1000;
    if (t < model.from || t >= model.end) {
      onClear();
      return;
    }
    onTip(event, { title: clockSec(t) });
  };

  return (
    <div
      ref={trackRef}
      className={`relative w-full overflow-hidden rounded-[2px] bg-ink-100 ${model.future ? 'opacity-45' : ''} ${
        onZoom ? 'cursor-zoom-in' : ''
      }`}
      style={{ height }}
      dir="ltr"
      onMouseMove={handleMove}
      onMouseLeave={onClear}
      onClick={
        onZoom
          ? (event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const t = model.from + ((event.clientX - rect.left) / rect.width) * model.span;
              if (t < model.end) onZoom(t);
            }
          : undefined
      }
    >
      {/* یک قطعه برای هر وضعیت پیوسته، نه یک عنصر برای هر باکت */}
      {model.runs.map((run, i) => (
        <span
          key={`run-${run.state}-${run.from}-${i}`}
          className="absolute inset-y-0 block"
          style={{
            left: `${pct(run.from)}%`,
            width: `${((run.to - run.from) / model.span) * 100}%`,
            background: STATE_COLORS[run.state],
          }}
        />
      ))}

      {/* خوشه‌های قطعی: هر قطعی قرمز، هر بازگشتِ کوتاه سبز؛ اگر درزها جا نشوند، بافت راه‌راه */}
      {clusters.map(({ cluster, from, to }) => {
        const widthPct = ((to - from) / model.span) * 100;
        const pieces = outagePieces(cluster)
          .map((piece) => ({
            ...piece,
            from: Math.max(piece.from, model.from),
            to: Math.min(piece.to, model.to, model.end),
          }))
          .filter((piece) => piece.to > piece.from);
        const smallest = pieces.length ? Math.min(...pieces.map((piece) => px(piece.to - piece.from))) : 0;
        const separate = pieces.length > 1 && smallest >= MIN_PIECE_PX;
        const many = cluster.outages.length > 1;

        let background = '#dc2626';
        if (separate) background = 'transparent';
        else if (many) background = 'repeating-linear-gradient(to right, #dc2626 0 3px, #22c55e 3px 4px)';

        let label: string | null = null;
        if (many && widthPct > 2.4) label = `${faDigits(cluster.outages.length)}×`;
        else if (!many && widthPct > 8) label = shortDur(cluster.downMs);

        return (
          <span
            key={`cluster-${cluster.from}`}
            className="absolute inset-y-0 z-[1] block"
            style={{ left: `${pct(from)}%`, width: `${Math.max(0.35, widthPct)}%`, background }}
          >
            {separate
              ? pieces.map((piece) => (
                  <span
                    key={`piece-${piece.from}`}
                    className="absolute inset-y-0 block"
                    style={{
                      left: `${((piece.from - from) / (to - from)) * 100}%`,
                      width: `${((piece.to - piece.from) / (to - from)) * 100}%`,
                      background: piece.state === 'down' ? '#dc2626' : STATE_COLORS.up,
                    }}
                  />
                ))
              : null}

            {label ? (
              <span
                className="num pointer-events-none absolute inset-0 grid place-items-center whitespace-nowrap text-[8.5px] font-semibold text-white"
                dir="ltr"
              >
                {label}
              </span>
            ) : null}
          </span>
        );
      })}

      {/* خط «اکنون» */}
      {model.nowIn ? (
        <span
          className="pointer-events-none absolute inset-y-0 z-10 w-px bg-brand-600/70"
          style={{ left: `${pct(NOW)}%` }}
          aria-hidden
        />
      ) : null}
    </div>
  );
}

/** مثلث ▼/▲ برای لحظهٔ قطع و وصل در دفتر رویدادها. */
function Marker({ dir, color, className = '' }: { dir: 'down' | 'up'; color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-0 w-0 border-x-[4px] border-x-transparent ${
        dir === 'down' ? 'border-t-[5px]' : 'border-b-[5px]'
      } ${className}`}
      style={dir === 'down' ? { borderTopColor: color } : { borderBottomColor: color }}
    />
  );
}

function TipCard({ tip }: { tip: Tip }) {
  const timeOnly = tip.status == null;

  return (
    <div
      className={
        timeOnly
          ? 'pointer-events-none fixed z-[1100] rounded-soft border border-ink-200 bg-surface/97 px-2 py-1 shadow-pop backdrop-blur'
          : 'pointer-events-none fixed z-[1100] w-[236px] rounded-soft border border-ink-200 bg-surface/97 p-2.5 shadow-pop backdrop-blur'
      }
      style={{
        left: tip.x,
        top: tip.y,
        transform: tip.y < 180 ? 'translate(-50%, 14px)' : 'translate(-50%, calc(-100% - 12px))',
      }}
      role="tooltip"
    >
      <p className={timeOnly ? 'num text-[10.5px] font-medium text-ink-700' : 'num text-[9.5px] text-ink-400'} dir="ltr">
        {tip.title}
      </p>

      {timeOnly ? null : (
        <>
          <div className="mt-1 flex items-center gap-1.5 rounded-[4px] bg-ink-50 px-2 py-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: tip.color }} />
            <span className="text-[11px] font-medium text-ink-800">{tip.status}</span>
            <span
              className="num ms-auto rounded-[3px] bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-700"
              dir="ltr"
            >
              {tip.duration}
            </span>
          </div>

          <p className="mt-2 text-[9px] text-ink-400">{tip.causeLabel ?? 'علت'}</p>
          <p className="text-[10.5px] text-ink-700">{tip.cause}</p>

          {tip.note ? (
            <p className="mt-1.5 border-t border-ink-100 pt-1.5 text-[9px] leading-relaxed text-ink-400">
              {tip.note}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

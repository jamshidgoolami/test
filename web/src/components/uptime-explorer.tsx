import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, AlertTriangle, ArrowRight, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { useApp, useAsync } from '../lib/store';
import { faDigits, fmtDuration, fmtPct } from '../lib/format';
import { Card, CardHeader } from './ui';
import {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  UPTIME_COLORS,
  WEEKDAY_SHORT,
  classifyPoint,
  clippedOutages,
  clippedSegments,
  clockLabel,
  clusterOutages,
  dayTitle,
  formatCalendar,
  isoLtr,
  localDateKey,
  localDayStart,
  mergeGapForWidth,
  mergeSameState,
  monthDays,
  outagePieces,
  rangeStats,
  weekdayIndex,
  type DayBucket,
  type TimeRun,
  type TimeWindow,
  type UptimeState,
} from '../lib/uptime';
import type { DeviceStatus, Outage, Series } from '../lib/types';

/*
 * کارت «دسترس‌پذیری و وضعیت اتصال»: فقط طراحی تأییدشده —
 * نمای روزانه (نوارهای پیوسته + دفتر رویدادها) و تقویم ۳۰ روز.
 */

/* ------------------------------ ثابت‌ها ------------------------------ */

/** ارتفاع هر نوار در نمای روزانه */
const DAY_LANE_HEIGHT = 30;
/** قطعه‌ای (قطعی یا درز بازگشت) که از این عرض کمتر باشد، جدا کشیده نمی‌شود. */
const MIN_PIECE_PX = 2;
/** کوتاه‌ترین بازهٔ نمای دقیق (بیشترین بزرگ‌نمایی). */
const ZOOM_MIN_SPAN = 5 * MINUTE_MS;
/** بلندترین بازهٔ نمای دقیق: یک روز کامل، یعنی کمترین بزرگ‌نمایی. */
const ZOOM_MAX_SPAN = DAY_MS;
/** بازهٔ پیش‌فرض وقتی روی یک نوار روزانه کلیک می‌شود. */
const ZOOM_OPEN_SPAN = HOUR_MS;
/** باکت نمای روزانه / ماهانه */
const DAY_BUCKET = 5 * MINUTE_MS;
const MONTH_BUCKET = 30 * MINUTE_MS;
/** تعداد روزهای تقویم */
const CALENDAR_DAYS = 30;
/** کمینهٔ سهم یک رنگ در خانهٔ روز تا رنگ‌های نازک هم دیده شوند. */
const MIN_SLICE_PCT = 6;

const STATE_LABELS: Record<UptimeState, string> = {
  up: 'سالم',
  warn: 'کندی',
  down: 'قطع',
  none: 'بدون داده',
};

const STATE_COLORS: Record<UptimeState, string> = {
  up: '#22c55e',
  warn: '#f59e0b',
  down: '#dc2626',
  none: UPTIME_COLORS.none,
};

/** گام باکت متناسب با بازهٔ دید تا پاسخ در بزرگ‌نمایی کم، سنگین نشود. */
function bucketForSpan(spanMs: number): number {
  if (spanMs <= 2 * HOUR_MS) return MINUTE_MS;
  if (spanMs <= 12 * HOUR_MS) return 5 * MINUTE_MS;
  return 15 * MINUTE_MS;
}

/** پنجرهٔ نمای دقیق را در بازهٔ مجاز (۵ دقیقه تا یک روز) و پیش از «اکنون» نگه می‌دارد. */
function clampZoomWindow(from: number, span: number, now: number): TimeWindow {
  const width = Math.min(ZOOM_MAX_SPAN, Math.max(ZOOM_MIN_SPAN, span));
  let start = Math.round(from / 1000) * 1000;
  if (start + width > now) start = Math.round((now - width) / 1000) * 1000;
  return { from: start, to: start + width };
}

/** ساعت با ثانیه، در منطقهٔ زمانی تنظیمات برنامه. */
function clockSecLabel(ts: number, tzOffset: number): string {
  const d = new Date(ts + tzOffset * MINUTE_MS);
  return faDigits(
    `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(
      d.getUTCSeconds()
    ).padStart(2, '0')}`
  );
}

const shortDur = (ms: number) => fmtDuration(ms / 1000, 'short');

/** ترکیب سه رنگ وضعیت در یک خانهٔ روز، به نسبت مدت هر وضعیت در آن روز. */
function mixBackground(upPct: number, warnPct: number, downPct: number): string {
  const parts = [
    { pct: upPct, color: STATE_COLORS.up },
    { pct: warnPct, color: STATE_COLORS.warn },
    { pct: downPct, color: STATE_COLORS.down },
  ].filter((part) => part.pct > 0);

  if (!parts.length) return STATE_COLORS.none;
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

/** سهم هر وضعیت در یک روز؛ قطعیِ ثبت‌شده بر باکت‌های ناموفق اولویت دارد. */
function mixDay(
  day: DayBucket,
  points: Series['points'],
  outages: Outage[],
  bucketMs: number,
  threshold: number | null | undefined,
  now: number
) {
  const end = Math.min(day.to, now);
  const span = Math.max(1, end - day.from);
  let upMs = 0;
  let warnMs = 0;
  let downMs = 0;

  for (const point of points) {
    const start = Math.max(point.t, day.from);
    const stop = Math.min(point.t + bucketMs, day.to, now);
    if (stop <= start || point.samples <= 0) continue;
    const state = classifyPoint(point, threshold);
    if (state === 'up') upMs += stop - start;
    else if (state === 'warn') warnMs += stop - start;
    else if (state === 'down') downMs += stop - start;
  }

  const recorded = clippedOutages(outages, day.from, end, now).reduce((sum, bar) => sum + (bar.to - bar.from), 0);
  downMs = Math.max(downMs, recorded);

  return { span, upMs, warnMs, downMs };
}

/* ------------------------------ انواع کمکی ------------------------------ */

interface Tip {
  x: number;
  y: number;
  /** روی نوارها فقط همین (زمان همان لحظه) نمایش داده می‌شود. */
  title: string;
  status?: string;
  color?: string;
  duration?: string;
  cause?: string;
  causeLabel?: string;
  note?: string;
}

interface ExplorerProps {
  deviceId: number | string;
  /** برای سازگاری با فراخوانی فعلی؛ در این طراحی نمایش داده نمی‌شود. */
  currentStatus?: DeviceStatus | string;
  threshold?: number | null;
  initialView?: string;
  className?: string;
}

type HoverHandler = (event: React.MouseEvent, tip: Omit<Tip, 'x' | 'y'>) => void;

/* ------------------------------ کامپوننت ------------------------------ */

export function AvailabilityExplorer({ deviceId, threshold, className = '' }: ExplorerProps) {
  const { settings, tzOffset } = useApp();
  const calendar = settings?.calendar === 'gregorian' ? 'gregorian' : 'jalali';

  const [tab, setTab] = useState<'day' | 'month'>('day');
  const [selectedDay, setSelectedDay] = useState(() => Date.now());
  /** پنجرهٔ دقیق روی همان روز؛ null یعنی نمای روزانه. */
  const [zoom, setZoom] = useState<TimeWindow | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    // قطعی باز و آمار «امروز» بدون دریافت دوبارهٔ داده هم به‌روز بماند.
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const dayStart = localDayStart(selectedDay, tzOffset);
  const todayStart = localDayStart(now, tzOffset);
  const monthWindow: TimeWindow = useMemo(
    () => ({ from: todayStart - (CALENDAR_DAYS - 1) * DAY_MS, to: todayStart + DAY_MS }),
    [todayStart]
  );
  const window: TimeWindow = tab === 'month' ? monthWindow : zoom ?? { from: dayStart, to: dayStart + DAY_MS };
  const isToday = dayStart === todayStart;
  const bucketMs = tab === 'month' ? MONTH_BUCKET : zoom ? bucketForSpan(window.to - window.from) : DAY_BUCKET;
  const live = window.from <= now && now < window.to;
  const pollMs = live ? (tab === 'month' ? 300_000 : zoom ? 30_000 : 60_000) : undefined;

  const seriesState = useAsync<Series>(
    (signal) => api.seriesWindow(deviceId, { from: window.from, to: window.to, bucket: bucketMs }, signal),
    [deviceId, window.from, window.to, bucketMs],
    { interval: pollMs }
  );
  const outageState = useAsync(
    (signal) => api.outagesWindow(deviceId, { from: window.from, to: window.to }, signal),
    [deviceId, window.from, window.to],
    { interval: pollMs }
  );

  const series = useMemo(() => {
    const data = seriesState.data;
    if (!data) return null;
    // در نمای دقیق، پنجره با هر زوم/جابه‌جایی عوض می‌شود؛ دادهٔ پیشین تا رسیدن
    // پاسخ تازه با همان باکت خودش نمایش داده می‌شود تا نمودار چشمک نزند.
    if (zoom) return data;
    if (Math.abs(data.from - window.from) > 1500 || Math.abs(data.to - window.to) > 1500) return null;
    return data;
  }, [seriesState.data, zoom, window.from, window.to]);

  const outages = useMemo(() => {
    const data = outageState.data;
    if (!data) return null;
    if (zoom) return data.items;
    if (typeof data.from !== 'number' || typeof data.to !== 'number') return null;
    if (Math.abs(data.from - window.from) > 1500 || Math.abs(data.to - window.to) > 1500) return null;
    return data.items;
  }, [outageState.data, zoom, window.from, window.to]);

  const points = series?.points ?? [];
  const outageItems = outages ?? [];
  const ready = Boolean(series) && outages !== null;
  // باکت واقعیِ پاسخ سرور؛ ممکن است با مقدار درخواستی فرق کند.
  const drawBucketMs = series?.bucketMs ?? bucketMs;

  const closedOutages = useMemo(() => outageItems.filter((outage) => outage.endedAt != null), [outageItems]);
  const events = useMemo(
    () => closedOutages.filter((outage) => outage.startedAt < window.to && (outage.endedAt as number) > window.from).length,
    [closedOutages, window.from, window.to]
  );

  const stats = useMemo(
    () => rangeStats(points, outageItems, window.from, window.to, drawBucketMs, threshold, now),
    [points, outageItems, window.from, window.to, drawBucketMs, threshold, now]
  );

  // خانه‌های تقویم فقط وقتی همین تب باز است محاسبه می‌شوند.
  const calendarDays = useMemo(
    () => (tab === 'month' ? monthDays(monthWindow, points, outageItems, drawBucketMs, tzOffset, threshold, now) : []),
    [tab, monthWindow, points, outageItems, drawBucketMs, tzOffset, threshold, now]
  );
  const monthAverage = useMemo(() => {
    const values = calendarDays.map((day) => day.stats.uptime).filter((value): value is number => value != null);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }, [calendarDays]);

  const showTip: HoverHandler = useCallback((event, info) => {
    // مختصات نسبت به viewport؛ تولتیپ در portal رندر می‌شود تا بریده نشود.
    const half = info.status == null ? 54 : 120;
    const viewportWidth = document.documentElement.clientWidth || 1024;
    setTip({
      ...info,
      x: Math.min(viewportWidth - half, Math.max(half, event.clientX)),
      y: Math.max(8, event.clientY),
    });
  }, []);

  const clearTip = useCallback(() => setTip(null), []);

  const refresh = () => {
    seriesState.refresh();
    outageState.refresh();
  };

  const closeZoom = () => {
    setZoom(null);
    setTip(null);
  };

  const openZoom = (ts: number) => {
    setZoom(clampZoomWindow(ts - ZOOM_OPEN_SPAN / 2, ZOOM_OPEN_SPAN, now));
    setTip(null);
  };

  const panZoom = (dir: number) => {
    if (!zoom) return;
    const span = zoom.to - zoom.from;
    setZoom(clampZoomWindow(zoom.from + dir * span * 0.7, span, now));
  };

  const changeTab = (next: 'day' | 'month') => {
    if (next === tab) return;
    setTab(next);
    setZoom(null);
    setTip(null);
  };

  const openDay = (ts: number) => {
    setSelectedDay(ts);
    setTab('day');
    setZoom(null);
    setTip(null);
  };

  const legend = (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-ink-100 pt-2.5 text-[10px] text-ink-500">
      {(['up', 'warn', 'down'] as UptimeState[]).map((state) => (
        <span key={state} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: STATE_COLORS[state] }} />
          {STATE_LABELS[state]}
        </span>
      ))}
      {tab === 'day' ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[3px]"
            style={{ background: 'repeating-linear-gradient(to right, #dc2626 0 3px, #22c55e 3px 4px)' }}
          />
          لرزش (چند قطعی کوتاه)
        </span>
      ) : null}
    </div>
  );

  return (
    <Card className={`flex flex-col overflow-visible ${className}`}>
      <CardHeader
        title="دسترس‌پذیری و وضعیت اتصال"
        subtitle="تاریخچهٔ یکپارچهٔ وضعیت اتصال، دسترس‌پذیری و قطعی‌های ثبت‌شده"
        icon={<Activity size={18} />}
        action={
          <button type="button" className="btn-ghost btn-xs" onClick={refresh} aria-label="به‌روزرسانی نمودار دسترس‌پذیری">
            <RefreshCw size={13} className={seriesState.refreshing || outageState.refreshing ? 'animate-spin' : ''} />
            به‌روزرسانی
          </button>
        }
      />

      {/* تب‌ها و چکیدهٔ همان بازه */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-0.5 rounded-pill bg-ink-100 p-0.5" role="tablist" aria-label="نمای زمانی">
          {(
            [
              ['day', 'روزانه'],
              ['month', '۳۰ روز'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => changeTab(key)}
              className={`rounded-pill px-3 py-1 text-[10.5px] transition-colors ${
                tab === key ? 'bg-surface font-medium text-ink-800 shadow-sm' : 'text-ink-500 hover:text-ink-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="chip border-ink-200 bg-ink-50 text-ink-600">
            <span className="num">{ready ? fmtPct(stats.uptime, 1) : '—'}</span>
            دسترس‌پذیری
          </span>
          <span className="chip border-sun-200 bg-sun-50 text-warning">
            <span className="num">{ready ? faDigits(events) : '—'}</span>
            رویداد
          </span>
          {tab === 'day' && !isToday ? (
            <button
              type="button"
              onClick={() => openDay(Date.now())}
              className="chip border-brand-200 bg-brand-50 text-accent hover:bg-brand-100"
            >
              امروز
            </button>
          ) : null}
        </div>
      </div>

      <div key={tab === 'day' ? dayStart : monthWindow.from} className="animate-fade-in">
        {!ready ? (
          <ExplorerSkeleton error={seriesState.error || outageState.error} onRetry={refresh} />
        ) : tab === 'day' ? (
          <>
            {zoom == null ? (
              <div className="mt-3">
                <DayLanes
                  window={{ from: dayStart, to: dayStart + DAY_MS }}
                  points={points}
                  bucketMs={drawBucketMs}
                  outages={closedOutages}
                  threshold={threshold}
                  tzOffset={tzOffset}
                  now={now}
                  onHover={showTip}
                  onLeave={clearTip}
                  onOpenHour={openZoom}
                />

                <p className="mt-1.5 text-[9.5px] text-ink-400">
                  نشانگر را روی هر نقطه از نوار ببرید تا زمان همان لحظه شناور نمایش داده شود؛ برای دیدن جزئیات
                  دقیقه‌به‌دقیقه، روی نوار کلیک کنید.
                </p>
              </div>
            ) : (
              <div className="mt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={closeZoom}
                      className="chip border-ink-200 bg-ink-50 text-ink-600 hover:bg-ink-100"
                    >
                      <ArrowRight size={12} />
                      بازگشت به نمای روزانه
                    </button>
                    <span className="num text-[10.5px] text-ink-600" dir="ltr">
                      {clockLabel(zoom.from, tzOffset)}–{clockLabel(zoom.to, tzOffset)}
                    </span>
                    {localDateKey(zoom.from, tzOffset) !== localDateKey(zoom.to - 1, tzOffset) ? (
                      <span className="text-[9.5px] text-ink-400">
                        {formatCalendar(zoom.from, { day: 'numeric', month: 'long' }, tzOffset, calendar)} تا{' '}
                        {formatCalendar(zoom.to, { day: 'numeric', month: 'long' }, tzOffset, calendar)}
                      </span>
                    ) : null}
                    <span className="num text-[10px] text-ink-400" dir="ltr">
                      {stats.uptime == null ? '—' : fmtPct(stats.uptime, 2)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1" dir="ltr">
                    <button
                      type="button"
                      aria-label="بازهٔ قبل"
                      onClick={() => panZoom(-1)}
                      className="grid h-6 w-6 place-items-center rounded-soft border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-50"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="بازهٔ بعد"
                      onClick={() => panZoom(1)}
                      disabled={zoom.to >= now - 1000}
                      className="grid h-6 w-6 place-items-center rounded-soft border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-50 disabled:opacity-35"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>

                <div className="mt-2.5">
                  <ZoomTimeline
                    window={zoom}
                    points={points}
                    bucketMs={drawBucketMs}
                    outages={closedOutages}
                    threshold={threshold}
                    tzOffset={tzOffset}
                    now={now}
                    onHover={showTip}
                    onLeave={clearTip}
                    onChange={setZoom}
                  />
                </div>

                <p className="mt-1.5 text-[9.5px] text-ink-400">
                  با چرخ ماوس روی نمودار زوم کنید (بیشترین بازه: یک روز کامل) و با نگه‌داشتن کلیک و کشیدن به چپ
                  یا راست، در زمان جابه‌جا شوید. هر نقطه با دقت ثانیه نمایش داده می‌شود.
                </p>
              </div>
            )}

            {legend}

            <OutageLog outages={closedOutages} from={dayStart} to={dayStart + DAY_MS} tzOffset={tzOffset} />
          </>
        ) : (
          <div className="mt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-[11.5px] font-medium text-ink-700">
                {CALENDAR_DAYS} روز گذشته تا {formatCalendar(todayStart, { day: 'numeric', month: 'long' }, tzOffset, calendar)}
              </p>
              <span className="num text-[10px] text-ink-500">
                {ready ? fmtPct(monthAverage, 2) : '—'} دسترس‌پذیری
              </span>
            </div>

            <MonthCalendar
              days={calendarDays}
              points={points}
              outages={closedOutages}
              bucketMs={drawBucketMs}
              threshold={threshold}
              tzOffset={tzOffset}
              calendar={calendar}
              selectedDay={dayStart}
              now={now}
              onHover={showTip}
              onLeave={clearTip}
              onOpenDay={openDay}
            />

            {legend}

            <p className="mt-2 text-[9.5px] leading-relaxed text-ink-400">
              سهم هر رنگ در خانهٔ هر روز، برابر مدت همان وضعیت در آن روز است (رنگ‌های بسیار نازک برای دیده شدن
              دست‌کم ۶٪ خانه را می‌گیرند). برای دیدن جزئیات، نشانگر را روی خانه ببرید و برای رفتن به آن روز، روی
              آن کلیک کنید.
            </p>
          </div>
        )}
      </div>

      {tip ? createPortal(<TipCard tip={tip} />, document.body) : null}
    </Card>
  );
}

/* --------------------------- نوار پیوستهٔ وضعیت --------------------------- */

/**
 * یک نوار پیوسته: پایهٔ سالم/کندی/بدون‌داده از باکت‌های واقعی و لایهٔ دقیق
 * قطعی‌های ثبت‌شده روی آن. اگر درز بازگشتِ یک خوشه روی صفحه دیده نشود،
 * خوشه با بافت راه‌راه و تعداد رویداد نشان داده می‌شود.
 */
function TimelineLane({
  from,
  to,
  end,
  runs,
  outages,
  height,
  future = false,
  tzOffset,
  now,
  onHover,
  onLeave,
  onOpen,
}: {
  from: number;
  to: number;
  /** انتهای دادهٔ موجود؛ بعد از آن (آینده) چیزی رسم نمی‌شود. */
  end: number;
  runs: TimeRun<UptimeState>[];
  outages: Outage[];
  height: number;
  future?: boolean;
  tzOffset: number;
  now: number;
  onHover: HoverHandler;
  onLeave: () => void;
  onOpen?: (ts: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  // آستانهٔ ادغام از عرض واقعی نوار می‌آید، نه از یک عدد ثابت زمانی.
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const span = Math.max(1, to - from);
  const pct = (t: number) => ((t - from) / span) * 100;
  const px = (ms: number) => (ms / span) * (width || 720);

  const clusters = useMemo(() => {
    const gapMs = mergeGapForWidth(MIN_PIECE_PX, span, width || 720);
    return clusterOutages(outages, now, gapMs)
      .map((cluster) => ({
        cluster,
        from: Math.max(cluster.from, from),
        to: Math.min(cluster.to, to, end),
      }))
      .filter((item) => item.to > item.from);
  }, [outages, now, span, width, from, to, end]);

  const timeAt = (clientX: number, rect: DOMRect) => {
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / (rect.width || 1)));
    return from + ratio * span;
  };

  return (
    <div
      ref={trackRef}
      dir="ltr"
      className={`relative w-full overflow-hidden rounded-[3px] bg-ink-100 ${future ? 'opacity-45' : ''} ${
        onOpen ? 'cursor-zoom-in' : ''
      }`}
      style={{ height }}
      onMouseMove={(event) => {
        if (future) return;
        const t = Math.floor(timeAt(event.clientX, event.currentTarget.getBoundingClientRect()) / 1000) * 1000;
        if (t < from || t >= end) {
          onLeave();
          return;
        }
        // فقط زمان همان لحظه؛ اطلاعات دیگر لازم نیست.
        onHover(event, { title: clockSecLabel(t, tzOffset) });
      }}
      onMouseLeave={onLeave}
      onClick={(event) => {
        if (!onOpen) return;
        const t = timeAt(event.clientX, event.currentTarget.getBoundingClientRect());
        if (t < end) onOpen(t);
      }}
    >
      {/* یک قطعه برای هر وضعیت پیوسته، نه یک عنصر برای هر باکت */}
      {runs.map((run, i) => (
        <span
          key={`run-${run.state}-${run.from}-${i}`}
          className="absolute inset-y-0 block"
          style={{
            left: `${pct(run.from)}%`,
            width: `${((run.to - run.from) / span) * 100}%`,
            background: STATE_COLORS[run.state],
          }}
        />
      ))}

      {/* خوشه‌های قطعی: قرمز برای قطع، سبز برای بازگشت کوتاه، راه‌راه اگر درز جا نشود */}
      {clusters.map(({ cluster, from: start, to: stop }) => {
        const widthPct = ((stop - start) / span) * 100;
        const pieces = outagePieces(cluster)
          .map((piece) => ({
            ...piece,
            from: Math.max(piece.from, from),
            to: Math.min(piece.to, stop, end),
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
            style={{ left: `${pct(start)}%`, width: `${Math.max(0.35, widthPct)}%`, background }}
          >
            {separate
              ? pieces.map((piece) => (
                  <span
                    key={`piece-${piece.from}`}
                    className="absolute inset-y-0 block"
                    style={{
                      left: `${((piece.from - start) / (stop - start)) * 100}%`,
                      width: `${((piece.to - piece.from) / (stop - start)) * 100}%`,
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

      {from <= now && now < to ? (
        <span
          className="pointer-events-none absolute inset-y-0 z-10 w-px bg-brand-600/70"
          style={{ left: `${pct(now)}%` }}
          aria-hidden
        />
      ) : null}
    </div>
  );
}

/* --------------------------- نمای روزانهٔ پیوسته --------------------------- */

function DayLanes({
  window,
  points,
  bucketMs,
  outages,
  threshold,
  tzOffset,
  now,
  onHover,
  onLeave,
  onOpenHour,
}: {
  window: TimeWindow;
  points: Series['points'];
  bucketMs: number;
  outages: Outage[];
  threshold?: number | null;
  tzOffset: number;
  now: number;
  onHover: HoverHandler;
  onLeave: () => void;
  onOpenHour: (ts: number) => void;
}) {
  const rows = useMemo(
    () =>
      Array.from({ length: 6 }, (_, i) => {
        const from = window.from + i * 4 * HOUR_MS;
        const to = from + 4 * HOUR_MS;
        return {
          from,
          to,
          future: from > now,
          runs: mergeSameState(
            clippedSegments(points, from, to, bucketMs, threshold).map((segment) => ({
              from: segment.from,
              to: segment.to,
              state: segment.state,
            }))
          ),
          bars: clippedOutages(outages, from, to, now),
          stats: rangeStats(points, outages, from, to, bucketMs, threshold, now),
        };
      }),
    [window.from, points, bucketMs, threshold, outages, now]
  );

  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="w-[78px] shrink-0 text-center text-[9px] text-ink-400 sm:w-[92px]">ساعت</span>
        {/* محور مشترک؛ هر ردیف دقیقاً ۴ ساعت است، پس ساعتِ داخل همان ردیف است */}
        <div className="flex flex-1 items-center justify-between text-[9.5px] text-ink-500" dir="ltr">
          {[0, 1, 2, 3, 4].map((h) => (
            <span key={h} className="num whitespace-nowrap">
              {isoLtr(`${faDigits(String(h).padStart(2, '0'))}:۰۰`)}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-1 flex gap-2">
        {/* برچسب هر نوار: بازهٔ ۴ ساعته و دسترس‌پذیری همان بازه */}
        <div className="flex w-[78px] shrink-0 flex-col gap-[3px] sm:w-[92px]">
          {rows.map((row) => (
            <div
              key={row.from}
              className={`flex flex-col justify-center text-right ${row.future ? 'opacity-45' : ''}`}
              style={{ height: DAY_LANE_HEIGHT }}
            >
              <span className="num text-[11px] font-medium text-ink-700" dir="ltr">
                {clockLabel(row.from, tzOffset)}–{clockLabel(row.to, tzOffset)}
              </span>
              <span className="num mt-0.5 text-[9px] text-ink-400" dir="ltr">
                {row.stats.uptime == null ? '—' : fmtPct(row.stats.uptime, 2)}
              </span>
            </div>
          ))}
        </div>

        {/* نوارهای پیوستهٔ روی‌هم */}
        <div className="flex min-w-0 flex-1 flex-col gap-[3px] rounded-[4px] bg-surface p-[2px] ring-1 ring-ink-200/80">
          {rows.map((row) => (
            <TimelineLane
              key={row.from}
              from={row.from}
              to={row.to}
              end={Math.min(row.to, now)}
              runs={row.runs}
              outages={row.bars.map((bar) => bar.outage)}
              height={DAY_LANE_HEIGHT}
              future={row.future}
              tzOffset={tzOffset}
              now={now}
              onHover={onHover}
              onLeave={onLeave}
              onOpen={row.future ? undefined : onOpenHour}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ دفتر رویدادها ------------------------------ */

/** فقط قطعی‌های بسته و ثبت‌شدهٔ همان روز؛ رکورد باز یا تخمینی در نمودار و دفتر نیست. */
function OutageLog({ outages, from, to, tzOffset }: { outages: Outage[]; from: number; to: number; tzOffset: number }) {
  const items = useMemo(
    () =>
      outages
        .filter((outage) => outage.endedAt != null && outage.startedAt < to && (outage.endedAt as number) > from)
        .sort((a, b) => a.startedAt - b.startedAt),
    [outages, from, to]
  );

  return (
    <div className="mt-3 overflow-hidden rounded-soft border border-ink-200">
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

      <div className="max-h-56 divide-y divide-ink-100 overflow-auto">
        {items.length ? (
          items.map((outage) => (
            <div
              key={outage.id}
              className="grid grid-cols-[minmax(0,1.6fr)_1.15fr_1.15fr_74px] items-center gap-2 px-3 py-2 text-[10.5px]"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 rounded-full bg-red-600" />
                <span className="truncate text-ink-700">{outage.cause || '—'}</span>
              </div>

              <span className="flex items-center gap-1 text-ink-700">
                <Marker dir="down" color="#dc2626" />
                <span className="num" dir="ltr">
                  {clockSecLabel(outage.startedAt, tzOffset)}
                </span>
              </span>

              <span className="flex items-center gap-1 text-ink-700">
                <Marker dir="up" color="#059669" />
                <span className="num" dir="ltr">
                  {clockSecLabel(outage.endedAt as number, tzOffset)}
                </span>
              </span>

              <span
                className="num justify-self-end rounded-pill bg-ink-100 px-1.5 py-0.5 text-[9.5px] font-medium text-ink-600"
                dir="ltr"
              >
                {shortDur((outage.endedAt as number) - outage.startedAt)}
              </span>
            </div>
          ))
        ) : (
          <p className="px-3 py-4 text-center text-[10.5px] text-ink-400">در این روز قطعی ثبت نشده است.</p>
        )}
      </div>
    </div>
  );
}

/** مثلث ▼/▲ لحظهٔ قطع و وصل؛ فقط در دفتر رویدادها. */
function Marker({ dir, color }: { dir: 'down' | 'up'; color: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-0 w-0 border-x-[4px] border-x-transparent ${
        dir === 'down' ? 'border-t-[5px]' : 'border-b-[5px]'
      }`}
      style={dir === 'down' ? { borderTopColor: color } : { borderBottomColor: color }}
    />
  );
}

/* ------------------------------ تقویم روزها ------------------------------ */

function MonthCalendar({
  days,
  points,
  outages,
  bucketMs,
  threshold,
  tzOffset,
  calendar,
  selectedDay,
  now,
  onHover,
  onLeave,
  onOpenDay,
}: {
  days: DayBucket[];
  points: Series['points'];
  outages: Outage[];
  bucketMs: number;
  threshold?: number | null;
  tzOffset: number;
  calendar: 'jalali' | 'gregorian';
  selectedDay: number;
  now: number;
  onHover: HoverHandler;
  onLeave: () => void;
  onOpenDay: (ts: number) => void;
}) {
  const lead = days.length ? weekdayIndex(days[0].from, tzOffset) : 0;
  const selectedKey = localDateKey(selectedDay, tzOffset);
  const todayKey = localDateKey(now, tzOffset);

  const dayTip = (day: DayBucket): Omit<Tip, 'x' | 'y'> => {
    const mix = mixDay(day, points, outages, bucketMs, threshold, now);
    const pctOf = (ms: number) => (mix.span ? (ms / mix.span) * 100 : 0);
    const uptime = day.stats.uptime;
    const state = uptime == null ? 'none' : uptime >= 99.5 ? 'up' : uptime >= 95 ? 'warn' : 'down';
    return {
      title: dayTitle(day.from, tzOffset, calendar),
      status: uptime == null ? 'بدون داده' : `${fmtPct(uptime, 2)} دسترس‌پذیری`,
      color: STATE_COLORS[state],
      duration: day.stats.downtimeMs ? shortDur(day.stats.downtimeMs) : '—',
      cause: day.stats.outageCount ? `${faDigits(day.stats.outageCount)} رویداد قطعی` : 'بدون رویداد',
      causeLabel: 'رویدادها',
      note: `سالم ${faDigits(pctOf(mix.upMs).toFixed(1))}٪ · کندی ${faDigits(pctOf(mix.warnMs).toFixed(1))}٪ · قطع ${faDigits(
        pctOf(mix.downMs).toFixed(1)
      )}٪`,
    };
  };

  return (
    <div className="mt-2 grid grid-cols-7 gap-1.5">
      {WEEKDAY_SHORT.map((label) => (
        <span key={label} className="text-center text-[9px] text-ink-400">
          {label}
        </span>
      ))}

      {Array.from({ length: lead }, (_, i) => (
        <span key={`lead-${i}`} className="h-[38px] rounded-[4px] bg-ink-50" />
      ))}

      {days.map((day) => {
        const mix = mixDay(day, points, outages, bucketMs, threshold, now);
        const pctOf = (ms: number) => (mix.span ? (ms / mix.span) * 100 : 0);
        const selected = day.dayKey === selectedKey;
        const isToday = day.dayKey === todayKey;
        const hasData = mix.upMs + mix.warnMs + mix.downMs > 0;

        return (
          <button
            key={day.dayKey}
            type="button"
            onClick={() => onOpenDay(day.from)}
            onMouseEnter={(event) => onHover(event, dayTip(day))}
            onMouseLeave={onLeave}
            aria-label={`${dayTitle(day.from, tzOffset, calendar)} — ${
              day.stats.uptime == null ? 'بدون داده' : fmtPct(day.stats.uptime, 2)
            }`}
            className={`relative h-[38px] rounded-[4px] text-[9.5px] font-medium transition-transform hover:scale-[1.03] ${
              selected ? 'ring-2 ring-ink-700 ring-offset-1' : 'ring-2 ring-transparent hover:ring-ink-300'
            } ${isToday && !selected ? 'ring-1 ring-brand-500/70' : ''}`}
            style={{
              background: hasData
                ? mixBackground(pctOf(mix.upMs), pctOf(mix.warnMs), pctOf(mix.downMs))
                : STATE_COLORS.none,
            }}
          >
            <span
              className="num absolute top-1 end-1.5 text-white"
              dir="ltr"
              style={{ textShadow: '0 1px 2px rgba(15,23,42,0.45)' }}
            >
              {formatCalendar(day.from, { day: 'numeric' }, tzOffset, calendar)}
            </span>
            {day.stats.outageCount > 0 ? (
              <span
                className="num absolute bottom-0.5 start-1.5 rounded-pill bg-black/25 px-1 text-[8px] font-medium text-white"
                dir="ltr"
              >
                {faDigits(day.stats.outageCount)}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------ نمای دقیق ------------------------------ */

/**
 * نمای دقیق با پنجرهٔ آزاد: چرخ ماوس زوم افقی است (لنگر زیر نشانگر) و کشیدن،
 * پنجره را در زمان جابه‌جا می‌کند؛ کمترین بزرگ‌نمایی یک روز کامل است.
 */
function ZoomTimeline({
  window,
  points,
  bucketMs,
  outages,
  threshold,
  tzOffset,
  now,
  onHover,
  onLeave,
  onChange,
}: {
  window: TimeWindow;
  points: Series['points'];
  bucketMs: number;
  outages: Outage[];
  threshold?: number | null;
  tzOffset: number;
  now: number;
  onHover: HoverHandler;
  onLeave: () => void;
  onChange: (next: TimeWindow) => void;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const pendingRef = useRef<TimeWindow | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const from = window.from;
  const to = window.to;
  const span = Math.max(1, to - from);

  const runs = useMemo(
    () =>
      mergeSameState(
        clippedSegments(points, from, to, bucketMs, threshold).map((segment) => ({
          from: segment.from,
          to: segment.to,
          state: segment.state,
        }))
      ),
    [points, from, to, bucketMs, threshold]
  );

  // کشیدن و چرخاندن پیاپی، ده‌ها پنجرهٔ تازه می‌سازد؛ تغییر پنجره با یک گام
  // کوتاه جمع می‌شود تا درخواست‌ها پشت‌سرهم فرستاده نشوند.
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    []
  );

  const commit = useCallback(
    (next: TimeWindow) => {
      pendingRef.current = next;
      if (timerRef.current) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const value = pendingRef.current;
        pendingRef.current = null;
        if (value) onChange(value);
      }, 90);
    },
    [onChange]
  );

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return; // اسکرول افقی طبیعی
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const anchor = from + ratio * span;
      const nextSpan = span * Math.exp(event.deltaY * 0.0018);
      commit(clampZoomWindow(anchor - ratio * Math.min(ZOOM_MAX_SPAN, nextSpan), nextSpan, now));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [from, span, now, commit]);

  /** نگه‌داشتن کلیک و کشیدن: جابه‌جایی پیوسته در زمان (تا «اکنون»). */
  const onMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    onLeave();
    const width = event.currentTarget.getBoundingClientRect().width || 1;
    const startX = event.clientX;
    const base = { from, to };
    const spanMs = base.to - base.from;
    draggingRef.current = true;
    setDragging(true);

    const onMove = (move: MouseEvent) => {
      commit(clampZoomWindow(base.from - ((move.clientX - startX) / width) * spanMs, spanMs, now));
    };
    const onUp = () => {
      draggingRef.current = false;
      setDragging(false);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const ticks = Array.from({ length: 7 }, (_, i) => from + (i * span) / 6);
  const labelAt = span < 10 * MINUTE_MS ? clockSecLabel : clockLabel;

  return (
    <div
      ref={frameRef}
      dir="ltr"
      className={`select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      onMouseDown={onMouseDown}
      onMouseLeave={onLeave}
    >
      <div className="flex items-center justify-between text-[9.5px] text-ink-500">
        {ticks.map((tick, i) => (
          <span key={i} className="num whitespace-nowrap">
            {labelAt(tick, tzOffset)}
          </span>
        ))}
      </div>

      <div className="mt-1 rounded-[4px] bg-surface p-[2px] ring-1 ring-ink-200/80">
        <TimelineLane
          from={from}
          to={to}
          end={Math.min(to, now)}
          runs={runs}
          outages={outages}
          height={84}
          tzOffset={tzOffset}
          now={now}
          onHover={draggingRef.current ? onLeave : onHover}
          onLeave={onLeave}
        />
      </div>
    </div>
  );
}

/* -------------------------------- تولتیپ -------------------------------- */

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
            <p className="mt-1.5 border-t border-ink-100 pt-1.5 text-[9px] leading-relaxed text-ink-400">{tip.note}</p>
          ) : null}
        </>
      )}
    </div>
  );
}

/* -------------------------------- بارگذاری -------------------------------- */

function ExplorerSkeleton({ error, onRetry }: { error?: string | null; onRetry: () => void }) {
  if (error) {
    return (
      <div className="mt-3 flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-soft border border-red-100 bg-red-50/50 p-5 text-center">
        <AlertTriangle size={22} className="text-danger" />
        <p className="text-[12px] font-medium text-danger">دریافت تاریخچه ممکن نشد</p>
        <p className="max-w-sm text-[10.5px] text-danger">{error}</p>
        <button type="button" className="btn-ghost btn-xs mt-1" onClick={onRetry}>
          <RefreshCw size={12} />
          تلاش دوباره
        </button>
      </div>
    );
  }
  return (
    <div className="mt-3 space-y-2">
      <div className="skeleton h-16 rounded-soft" />
      <div className="skeleton h-16 rounded-soft" />
      <div className="skeleton h-16 rounded-soft" />
      <div className="skeleton h-12 rounded-soft" />
    </div>
  );
}

export default AvailabilityExplorer;

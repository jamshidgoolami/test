import React, { useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import ChartTooltip from '@/components/ChartTooltip';
import { fmtClock } from '@/lib/format';
import { formatBitrate } from '../servers/shared';
import type { SwitchPortTrafficPoint } from '@/lib/types';

/**
 * نمودار ترافیک یک پورت
 * ----------------------------------------------------------------
 * - پهن و کم‌ارتفاع (۹۶px) تا در کنار ۴۸ پورت دیگر، فهرست را بلند نکند و در
 *   همان حال روند یک‌ساعته قابل تشخیص بماند.
 * - دو سری rx/tx با رنگ ثابت و راهنمای مشترک؛ محور Y حذف شده چون مقدار دقیق
 *   با نگه‌داشتن نشانگر و در ستون «ترافیک» خوانده می‌شود.
 * - پورت خاموش به‌جای نمودار خط صفر، پیام صریح نشان می‌دهد؛ خط صفر با «ترافیک
 *   صفر» اشتباه گرفته می‌شد.
 */
export function PortTrafficChart({
  points,
  height = 96,
  showAxis = true,
  dimmed = false,
}: {
  points: SwitchPortTrafficPoint[];
  height?: number;
  showAxis?: boolean;
  dimmed?: boolean;
}) {
  const uid = React.useId().replace(/:/g, '');
  const rxId = `sw-rx-${uid}`;
  const txId = `sw-tx-${uid}`;

  const { data, hasTraffic, peak } = useMemo(() => {
    const clean = points.map((p) => ({
      t: p.t,
      rx: p.rx,
      tx: p.tx,
    }));
    let max = 0;
    let any = false;
    for (const p of clean) {
      if (p.rx != null || p.tx != null) any = true;
      max = Math.max(max, p.rx ?? 0, p.tx ?? 0);
    }
    return { data: clean, hasTraffic: any && max > 0, peak: max };
  }, [points]);

  if (!data.length) {
    return (
      <div
        className={`grid place-items-center rounded-soft bg-ink-50 text-ink-400 ${height < 60 ? 'text-[10px]' : 'text-[11px]'}`}
        style={{ height }}
      >
        داده‌ای ثبت نشده
      </div>
    );
  }

  if (!hasTraffic) {
    // در نمای فشردهٔ فهرست (ارتفاع کم) توضیح دو خطی جا نمی‌شود؛ فقط یک خط کوتاه.
    if (height < 60) {
      return (
        <div
          className="grid place-items-center rounded-soft border border-dashed border-ink-200 text-[10px] text-ink-400"
          style={{ height }}
          title="در این یک ساعت ترافیکی رد و بدل نشده"
        >
          بی‌ترافیک
        </div>
      );
    }
    return (
      <div
        className="flex flex-col items-center justify-center gap-1 rounded-soft border border-dashed border-ink-200 bg-ink-50/60 text-ink-400"
        style={{ height }}
      >
        <span className="text-[11px]">در این یک ساعت ترافیکی رد و بدل نشده</span>
        <span className="text-[10px] opacity-70">پورت متصل است ولی شمارنده‌ها صفر مانده‌اند</span>
      </div>
    );
  }

  return (
    <div className={dimmed ? 'opacity-60' : ''}>
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={data} margin={{ top: 4, right: 2, left: 0, bottom: showAxis ? 12 : 0 }}>
          <defs>
            <linearGradient id={rxId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2563eb" stopOpacity={0.34} />
              <stop offset="100%" stopColor="#2563eb" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id={txId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.3} />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="t"
            hide={!showAxis}
            tickFormatter={(v: number) => fmtClock(v)}
            tick={{ fontSize: 9, fill: 'var(--chart-tick)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={40}
            interval="preserveStartEnd"
          />
          <YAxis hide domain={[0, Math.max(peak * 1.15, 1)]} />
          <ChartTooltip
            cursor={{ stroke: 'var(--chart-guide)', strokeDasharray: '3 3' }}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <div
                  dir="rtl"
                  className="rounded-soft border border-ink-200 bg-surface px-2.5 py-2 text-[11px] shadow-card"
                >
                  <div className="mb-1 font-medium text-ink-600 num">{fmtClock(Number(label))}</div>
                  {payload.map((row) => (
                    <div key={String(row.dataKey)} className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-1.5 text-ink-500">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ background: row.color as string }}
                          aria-hidden
                        />
                        {row.dataKey === 'rx' ? 'دریافت' : 'ارسال'}
                      </span>
                      <span className="font-medium text-ink-700 num">{formatBitrate(row.value as number)}</span>
                    </div>
                  ))}
                </div>
              ) : null
            }
          />
          <Area
            type="monotone"
            dataKey="rx"
            stroke="#2563eb"
            strokeWidth={1.6}
            fill={`url(#${rxId})`}
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
          <Area
            type="monotone"
            dataKey="tx"
            stroke="#8b5cf6"
            strokeWidth={1.6}
            fill={`url(#${txId})`}
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** راهنمای کوچک رنگ‌ها برای دو سری */
export function TrafficLegend({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-3 text-[10.5px] text-ink-500 ${className}`}>
      <span className="inline-flex items-center gap-1">
        <span className="h-1.5 w-3 rounded-full bg-[#2563eb]" aria-hidden />
        دریافت
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="h-1.5 w-3 rounded-full bg-[#8b5cf6]" aria-hidden />
        ارسال
      </span>
    </span>
  );
}

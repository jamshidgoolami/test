import { Badge } from '../../components/ui';
import { faDigits } from '../../lib/format';
import type { SwitchFamily, SwitchHealth, SwitchPortState } from '../../lib/types';

export { formatBitrate, formatBytes, formatNumber, formatTemp, formatUptime } from '../servers/shared';

/**
 * معنای رنگ‌ها و برچسب‌های پورت
 * ----------------------------------------------------------------
 * رنگ هر پورت فقط یک لایهٔ اطلاعات است؛ در جدول پورت و راهنما، متن و نشانهٔ
 * شکلی هم تکرار می‌شود تا برای کاربر کم‌بینا هم قابل خواندن باشد.
 */
export const PORT_STATE_META: Record<
  SwitchPortState,
  { label: string; short: string; color: string; soft: string; tone: 'emerald' | 'brand' | 'ink' | 'sun' | 'red' }
> = {
  active: { label: 'فعال', short: 'فعال', color: '#16a34a', soft: 'bg-emerald-500/12', tone: 'emerald' },
  idle: { label: 'متصل، بدون ترافیک', short: 'بی‌ترافیک', color: '#0ea5e9', soft: 'bg-sky-500/12', tone: 'brand' },
  down: { label: 'قطع', short: 'قطع', color: '#94a3b8', soft: 'bg-ink-400/12', tone: 'ink' },
  disabled: { label: 'غیرفعال (admin down)', short: 'غیرفعال', color: '#64748b', soft: 'bg-ink-500/12', tone: 'ink' },
  error: { label: 'خطا / خط روی لینک', short: 'خطا', color: '#dc2626', soft: 'bg-red-500/12', tone: 'red' },
};

export const PORT_STATE_ORDER: SwitchPortState[] = ['active', 'idle', 'down', 'disabled', 'error'];

export function portStateMeta(state: SwitchPortState) {
  return PORT_STATE_META[state] ?? PORT_STATE_META.down;
}

export const SWITCH_HEALTH_META: Record<
  SwitchHealth,
  { label: string; tone: 'emerald' | 'sun' | 'red' | 'ink'; color: string; hint: string }
> = {
  ok: {
    label: 'سالم',
    tone: 'emerald',
    color: '#16a34a',
    hint: 'همهٔ پورت‌ها عادی‌اند و آخرین پول موفق بوده است.',
  },
  warning: {
    label: 'هشدار',
    tone: 'sun',
    color: '#d97706',
    hint: 'خطای شمارشی، نوسان لینک یا فشار PoE دیده شده است.',
  },
  critical: {
    label: 'بحرانی',
    tone: 'red',
    color: '#dc2626',
    hint: 'سوییچ پاسخ نمی‌دهد یا داده‌اش کهنه است؛ مقادیر قابل اعتماد نیستند.',
  },
  unknown: {
    label: 'نامشخص',
    tone: 'ink',
    color: '#64748b',
    hint: 'هنوز هیچ پول موفقی ثبت نشده است.',
  },
};

export function SwitchHealthBadge({ health, className = '' }: { health?: SwitchHealth | null; className?: string }) {
  const meta = SWITCH_HEALTH_META[health ?? 'unknown'] ?? SWITCH_HEALTH_META.unknown;
  return (
    <Badge tone={meta.tone} className={className}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} aria-hidden />
      {meta.label}
    </Badge>
  );
}

export const FAMILY_META: Record<SwitchFamily, { label: string; note: string; portExample: string }> = {
  cbs350: {
    label: 'Cisco CBS350',
    note: 'سری Small Business 350 — نام پورت کوتاه (Gi1/0/1)',
    portExample: 'Gi1/0/1',
  },
  catalyst9200: {
    label: 'Catalyst 9200',
    note: 'سری Catalyst 9200 — نام پورت کامل (GigabitEthernet1/0/1)',
    portExample: 'GigabitEthernet1/0/1',
  },
  generic: {
    label: 'سوییچ عمومی',
    note: 'فقط IF-MIB استاندارد؛ بدون MIB اختصاصی',
    portExample: 'Gi1/0/1',
  },
};

export function familyMeta(family: SwitchFamily) {
  return FAMILY_META[family] ?? FAMILY_META.generic;
}

/** درصد اشغال پورت‌ها برای نوار پیشرفت */
export function portUsage(counts: { up: number; total: number }): number {
  if (!counts.total) return 0;
  return Math.round((counts.up / counts.total) * 100);
}

/** «۱۲ از ۲۴» با رقم فارسی */
export function countLabel(value: number, total: number): string {
  return `${faDigits(value)} از ${faDigits(total)}`;
}

/** رنگ نوار پیشرفت بر اساس نسبت پورت‌های up */
export function usageColor(pct: number): string {
  if (pct >= 75) return '#16a34a';
  if (pct >= 40) return '#0ea5e9';
  if (pct >= 15) return '#f59e0b';
  return '#94a3b8';
}

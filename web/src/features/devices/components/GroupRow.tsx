import { faDigits } from '../../../lib/format';

export function GroupRow({
  name,
  color,
  total,
  online,
  offline,
  active,
  onClick,
}: {
  name: string;
  color: string;
  total: number;
  online: number;
  offline: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group w-full rounded-xl border px-3 py-2.5 text-right transition-all duration-200 ${
        active
          ? 'border-brand-200 bg-gradient-to-l from-brand-50/90 to-surface shadow-[inset_0_0_0_1px_rgb(var(--nw-brand-200)/0.35)]'
          : 'border-ink-100/90 bg-surface/70 hover:-translate-y-px hover:border-brand-200/80 hover:shadow-soft'
      }`}
    >
      <span className="flex items-center gap-2.5">
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white/70"
          style={{ background: color, boxShadow: `0 0 0 3px ${color}22` }}
        />
        <span className={`min-w-0 flex-1 truncate text-[12.5px] font-medium ${active ? 'text-accent' : 'text-ink-700'}`}>{name}</span>
      </span>
      <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px]">
        <span className="text-ink-400">
          کل: <span className="num font-medium text-ink-600">{faDigits(total)}</span>
        </span>
        <span className="text-success">
          وصل: <span className="num font-medium">{faDigits(online)}</span>
        </span>
        <span className="text-danger">
          قطع: <span className="num font-medium">{faDigits(offline)}</span>
        </span>
        <span className="text-ink-400">
          غیرفعال:{' '}
          <span className="num font-medium text-ink-500">{faDigits(Math.max(0, total - online - offline))}</span>
        </span>
      </span>
    </button>
  );
}

import React from 'react';
import { Moon, Monitor, Sun } from 'lucide-react';
import { useTheme, type ThemeMode } from '../lib/theme';

/** دکمهٔ فشردهٔ تعویض تم برای نوار بالای برنامه. */
export function ThemeIconButton({ className = 'btn-ghost btn-xs btn-icon' }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  const dark = resolved === 'dark';
  const Icon = dark ? Moon : Sun;
  return (
    <button
      type="button"
      className={className}
      onClick={toggle}
      title={dark ? 'تغییر به تم روشن' : 'تغییر به تم تاریک'}
      aria-label={dark ? 'تغییر به تم روشن' : 'تغییر به تم تاریک'}
      aria-pressed={dark}
    >
      <Icon size={16} />
    </button>
  );
}

const OPTIONS: { key: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { key: 'light', label: 'روشن', icon: <Sun size={14} /> },
  { key: 'dark', label: 'تاریک', icon: <Moon size={14} /> },
  { key: 'system', label: 'هم‌سیستم', icon: <Monitor size={14} /> },
];

/** انتخاب سه‌حالتهٔ تم برای صفحهٔ تنظیمات و صفحهٔ ورود. */
export function ThemeSegmented({ label = 'تم برنامه' }: { label?: string }) {
  const { mode, setMode } = useTheme();
  return (
    <div className="inline-flex w-full gap-1 rounded-xl border border-ink-200/80 bg-ink-50/70 p-1 sm:w-auto" role="radiogroup" aria-label={label}>
      {OPTIONS.map((option) => {
        const active = mode === option.key;
        return (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setMode(option.key)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors duration-150 sm:flex-none ${
              active ? 'bg-surface text-brand-700 shadow-sm ring-1 ring-inset ring-ink-200/60' : 'text-ink-500 hover:bg-surface/70 hover:text-ink-700'
            }`}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

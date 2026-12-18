import type { ThemeKind, UserSettingsDTO } from '@/features/notes/lib/types';
import { setDateFormat } from '@/features/notes/lib/calendar';

export const FONT_STACKS: Record<UserSettingsDTO['fontFamily'], string> = {
  vazirmatn: '"Vazirmatn Variable", "Vazirmatn", "Inter Variable", ui-sans-serif, system-ui, sans-serif',
  inter: '"Inter Variable", "Vazirmatn Variable", "Vazirmatn", ui-sans-serif, system-ui, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif',
};

export const ACCENT_COLORS: Array<{ value: UserSettingsDTO['accentColor']; labelFa: string; labelEn: string }> = [
  { value: 'teal', labelFa: 'سبزآبی', labelEn: 'Teal' },
  { value: 'indigo', labelFa: 'نیلی', labelEn: 'Indigo' },
  { value: 'rose', labelFa: 'سرخابی', labelEn: 'Rose' },
  { value: 'amber', labelFa: 'کهربایی', labelEn: 'Amber' },
  { value: 'emerald', labelFa: 'زمردی', labelEn: 'Emerald' },
];

function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

export function nextThemeMode(mode: ThemeKind): ThemeKind {
  if (mode === 'light') return 'dark';
  if (mode === 'dark') return 'system';
  return 'light';
}

export function resolveTheme(mode: ThemeKind): 'light' | 'dark' {
  if (mode === 'system') return prefersDark() ? 'dark' : 'light';
  return mode;
}

/** Sends an explicit theme choice to the main NetWatch theme provider. */
export function syncMainTheme(mode: ThemeKind): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('nw:theme-request', { detail: mode }));
}

/**
 * Applies editor typography preferences for the notes area. Theme and direction
 * are controlled by the main application (NetWatch) so the whole UI stays consistent.
 */
export function applySettingsToDocument(settings: UserSettingsDTO): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--font-app', FONT_STACKS[settings.fontFamily] ?? FONT_STACKS.vazirmatn);
  root.style.setProperty('--editor-font-size', `${settings.fontSize}px`);
  root.style.setProperty('--content-max-width', `${settings.contentWidth}px`);
  setDateFormat(settings.dateFormat);
}

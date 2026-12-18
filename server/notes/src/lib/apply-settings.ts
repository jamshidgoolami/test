import type { ThemeKind, UserSettingsDTO } from './types';
import { setDateFormat } from './calendar';

export const FONT_STACKS: Record<UserSettingsDTO['fontFamily'], string> = {
  vazirmatn: '"Vazirmatn Variable", "Inter Variable", ui-sans-serif, system-ui, sans-serif',
  inter: '"Inter Variable", "Vazirmatn Variable", ui-sans-serif, system-ui, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif',
};

export const ACCENT_COLORS: Array<{ value: UserSettingsDTO['accentColor']; labelFa: string; labelEn: string }> = [
  { value: 'teal', labelFa: 'سبزآبی', labelEn: 'Teal' },
  { value: 'indigo', labelFa: 'نیلی', labelEn: 'Indigo' },
  { value: 'rose', labelFa: 'سرخابی', labelEn: 'Rose' },
  { value: 'amber', labelFa: 'کهربایی', labelEn: 'Amber' },
  { value: 'emerald', labelFa: 'زمردی', labelEn: 'Emerald' },
];

let currentThemeMode: ThemeKind = 'light';
let systemListenerBound = false;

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

function bindSystemThemeListener(): void {
  if (systemListenerBound || typeof window === 'undefined' || !window.matchMedia) return;
  systemListenerBound = true;
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (currentThemeMode === 'system') {
      document.documentElement.dataset.theme = prefersDark() ? 'dark' : 'light';
    }
  };
  if (typeof query.addEventListener === 'function') query.addEventListener('change', onChange);
  else if (typeof query.addListener === 'function') query.addListener(onChange);
}

/** Applies appearance settings (theme, accent, density, fonts, sizes, date format) to the root. */
export function applySettingsToDocument(settings: UserSettingsDTO): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  currentThemeMode = settings.theme;
  root.dataset.theme = resolveTheme(settings.theme);
  root.dataset.themeMode = settings.theme;
  root.dataset.accent = settings.accentColor ?? 'teal';
  root.dataset.density = settings.density ?? 'comfortable';
  root.style.setProperty('--font-app', FONT_STACKS[settings.fontFamily] ?? FONT_STACKS.vazirmatn);
  root.style.setProperty('--editor-font-size', `${settings.fontSize}px`);
  root.style.setProperty('--content-max-width', `${settings.contentWidth}px`);
  setDateFormat(settings.dateFormat);
  bindSystemThemeListener();
}

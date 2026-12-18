'use client';

import { useCallback, useMemo } from 'react';
import { translate, type Translate } from '@/features/notes/lib/i18n';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { CalendarKind, Locale } from '@/features/notes/lib/types';

export interface I18n {
  locale: Locale;
  calendar: CalendarKind;
  dir: 'rtl' | 'ltr';
  isRtl: boolean;
  t: Translate;
}

export function useI18n(): I18n {
  const locale = useWorkspaceStore((state) => state.snapshot?.settings.locale ?? 'fa');
  const calendar = useWorkspaceStore((state) => state.snapshot?.settings.calendar ?? 'jalali');
  const t = useCallback<Translate>((key, vars) => translate(locale, key, vars), [locale]);
  return useMemo(
    () => ({ locale, calendar, dir: locale === 'fa' ? 'rtl' : 'ltr', isRtl: locale === 'fa', t }),
    [locale, calendar, t],
  );
}

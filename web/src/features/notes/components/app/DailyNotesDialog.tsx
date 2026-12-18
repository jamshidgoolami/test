'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useNoteActions } from '@/features/notes/hooks/use-note-actions';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import {
  buildCalendarMonth,
  formatDailyDateString,
  localToday,
  shiftCalendarView,
  switchCalendarView,
  todayView,
  type CalendarView,
} from '@/features/notes/lib/calendar';
import { cn } from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import type { CalendarKind, DailyEntryDTO, UserSettingsDTO } from '@/features/notes/lib/types';

interface DailyNotesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DailyNotesDialog({ open, onOpenChange }: DailyNotesDialogProps) {
  const { t, locale, calendar, isRtl } = useI18n();
  const { openDaily } = useNoteActions();
  const [view, setView] = useState<CalendarView>(() => todayView(calendar));
  const [entries, setEntries] = useState<Record<string, DailyEntryDTO>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingDate, setOpeningDate] = useState<string | null>(null);
  const [switchingCalendar, setSwitchingCalendar] = useState(false);
  const requestRef = useRef(0);

  const month = useMemo(() => buildCalendarMonth(view, locale), [view, locale]);
  const today = localToday().date;

  // Jump to the current month each time the dialog opens.
  useEffect(() => {
    if (open) {
      setView(todayView(calendar));
      setError(null);
      setOpeningDate(null);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  }, [open]);

  // Load daily-note markers for the visible month.
  useEffect(() => {
    if (!open) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    apiFetch<{ entries: DailyEntryDTO[] }>(
      `/api/negar/daily?from=${month.monthStart}&to=${month.monthEnd}`,
    )
      .then(({ entries: list }) => {
        if (requestId !== requestRef.current) return;
        const map: Record<string, DailyEntryDTO> = {};
        for (const entry of list) map[entry.date] = entry;
        setEntries(map);
      })
      .catch((err) => {
        if (requestId !== requestRef.current) return;
        setError(errorMessage(err, locale));
      })
      .finally(() => {
        if (requestId === requestRef.current) setLoading(false);
      });
  }, [open, month.monthStart, month.monthEnd, locale]);

  const handleOpenDate = useCallback(
    async (date: string) => {
      if (openingDate) return;
      setOpeningDate(date);
      try {
        await openDaily(date);
        useUiStore.getState().setMobilePanel('none');
        onOpenChange(false);
      } catch (err) {
        toast.error(errorMessage(err, locale) || t('dailyError'));
      } finally {
        setOpeningDate(null);
      }
    },
    [locale, onOpenChange, openDaily, openingDate, t],
  );

  const handleCalendarChange = async (target: CalendarKind) => {
    if (target === view.calendar || switchingCalendar) return;
    const previous = view;
    setView(switchCalendarView(view, target));
    setSwitchingCalendar(true);
    try {
      const settings = await apiFetch<UserSettingsDTO>('/api/negar/settings', {
        method: 'PUT',
        body: { calendar: target },
      });
      useWorkspaceStore.getState().setSettings(settings);
    } catch (err) {
      setView(previous);
      toast.error(errorMessage(err, locale));
    } finally {
      setSwitchingCalendar(false);
    }
  };

  const PrevIcon = isRtl ? ChevronRight : ChevronLeft;
  const NextIcon = isRtl ? ChevronLeft : ChevronRight;

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!openingDate) onOpenChange(next);
      }}
      title={t('dailyTitle')}
      description={t('dailyDescription')}
      size="calendar"
      headerIcon={<CalendarDays className="h-4.5 w-4.5" aria-hidden />}
      footer={
        <>
          <span className="me-auto flex items-center gap-1.5 text-[12.5px] text-muted">
            <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />
            {t('dailyHasNote')}
          </span>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={Boolean(openingDate)}>
            {t('close')}
          </Button>
          <Button variant="primary" onClick={() => void handleOpenDate(today)} loading={openingDate === today}>
            <CalendarDays className="h-4 w-4" aria-hidden />
            {t('dailyToday')}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl bg-surface-2 p-1" role="group" aria-label={t('settingsCalendar')}>
          <button
            type="button"
            onClick={() => void handleCalendarChange('jalali')}
            aria-pressed={view.calendar === 'jalali'}
            disabled={switchingCalendar}
            className={cn(
              'h-7.5 rounded-lg px-3 text-xs font-medium transition disabled:opacity-60',
              view.calendar === 'jalali' ? 'bg-surface text-primary-strong shadow-sm' : 'text-muted hover:text-ink',
            )}
          >
            {t('dailyCalendarJalali')}
          </button>
          <button
            type="button"
            onClick={() => void handleCalendarChange('gregorian')}
            aria-pressed={view.calendar === 'gregorian'}
            disabled={switchingCalendar}
            className={cn(
              'h-7.5 rounded-lg px-3 text-xs font-medium transition disabled:opacity-60',
              view.calendar === 'gregorian' ? 'bg-surface text-primary-strong shadow-sm' : 'text-muted hover:text-ink',
            )}
          >
            {t('dailyCalendarGregorian')}
          </button>
        </div>

        <div className="ms-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setView((current) => shiftCalendarView(current, -1))}
            aria-label={t('dailyPrevMonth')}
            title={t('dailyPrevMonth')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            <PrevIcon className="h-4 w-4" aria-hidden />
          </button>
          <span className="min-w-[9.5rem] text-center text-sm font-bold text-ink" aria-live="polite">
            {month.label}
          </span>
          <button
            type="button"
            onClick={() => setView((current) => shiftCalendarView(current, 1))}
            aria-label={t('dailyNextMonth')}
            title={t('dailyNextMonth')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            <NextIcon className="h-4 w-4" aria-hidden />
          </button>
          {loading ? <Loader2 className="ms-1 h-3.5 w-3.5 animate-spin text-muted" aria-hidden /> : null}
        </div>
      </div>

      {error ? (
        <p className="banner-danger mt-3 rounded-xl px-3 py-2 text-xs leading-6">
          {error}
        </p>
      ) : null}

      <div className="mt-4">
        <div className="mb-1 grid grid-cols-7 gap-1.5">
          {month.weekdayLabels.map((label, index) => (
            <div key={`${label}-${index}`} className="py-1 text-center text-[12px] font-semibold text-muted">
              {label}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {month.cells.map((cell) => {
            const entry = entries[cell.date];
            const isOpening = openingDate === cell.date;
            return (
              <button
                key={cell.date}
                type="button"
                onClick={() => void handleOpenDate(cell.date)}
                disabled={Boolean(openingDate)}
                title={entry ? entry.title : undefined}
                aria-label={`${formatDailyDateString(cell.date, locale, view.calendar)}${entry ? ` — ${t('dailyHasNote')}` : ''}`}
                className={cn(
                  'relative flex h-[3.2rem] flex-col items-center justify-center rounded-xl border text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-wait sm:h-16',
                  cell.inMonth
                    ? 'border-line bg-surface text-ink hover:border-primary/40 hover:bg-primary-soft/40'
                    : 'border-transparent bg-surface-2/40 text-muted/50 hover:bg-surface-2',
                  cell.isToday && 'border-primary bg-primary-soft font-bold text-primary-strong',
                  entry && cell.inMonth && !cell.isToday && 'bg-primary-soft/40',
                )}
              >
                <span className="leading-none">{cell.day.toLocaleString(locale === 'fa' ? 'fa-IR' : 'en-US')}</span>
                {entry ? (
                  <span
                    className={cn(
                      'absolute bottom-1.5 h-1.5 w-1.5 rounded-full',
                      cell.isToday ? 'bg-primary-strong' : 'bg-primary',
                    )}
                    aria-hidden
                  />
                ) : null}
                {isOpening ? (
                  <Loader2 className="absolute end-1.5 top-1.5 h-3 w-3 animate-spin text-primary" aria-hidden />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

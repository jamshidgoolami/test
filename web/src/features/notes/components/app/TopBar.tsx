'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch } from '@/features/notes/lib/api-client';
import { useUiStore } from '@/features/notes/stores/ui-store';
import type { ReminderDTO } from '@/features/notes/lib/types';

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The top bar was removed; its remaining controls live as icons in the tree panel. */
export type AppDialogKind = 'daily' | 'trash' | 'tags' | 'templates';

export function ReminderBell() {
  const { t, locale } = useI18n();
  const [reminders, setReminders] = useState<ReminderDTO[]>([]);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  const keyFor = (item: ReminderDTO) => `${item.noteId}:${item.kind}:${item.label}`;

  const load = useCallback(async () => {
    try {
      const result = await apiFetch<{ reminders: ReminderDTO[] }>('/api/negar/reminders');
      let stored: string[] = [];
      try {
        const raw = window.localStorage.getItem(`negar-reminders-${todayKey()}`);
        stored = raw ? (JSON.parse(raw) as string[]) : [];
      } catch {
        stored = [];
      }
      const set = new Set(stored);
      setDismissed(set);
      const active = result.reminders;
      setReminders(active);
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        for (const item of active) {
          if (!set.has(keyFor(item)) && !localStorage.getItem(`negar-reminder-shown-${todayKey()}-${keyFor(item)}`)) {
            try {
              new Notification(`${t('reminderTitle')}: ${item.title}`, {
                body: item.kind === 'property' ? item.label : t('reminderDue'),
              });
              localStorage.setItem(`negar-reminder-shown-${todayKey()}-${keyFor(item)}`, '1');
            } catch {
              // Browser notification is optional.
            }
          }
        }
      }
    } catch {
      // Non-critical background poll.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const visible = reminders.filter((item) => !dismissed.has(keyFor(item)));

  const dismiss = (item: ReminderDTO) => {
    const next = new Set(dismissed);
    next.add(keyFor(item));
    setDismissed(next);
    try {
      window.localStorage.setItem(`negar-reminders-${todayKey()}`, JSON.stringify([...next]));
    } catch {
      // Ignore storage errors.
    }
  };

  return (
    <div className="relative">
      <Tip label={t('reminderTitle')}>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-label={t('reminderTitle')}
          aria-expanded={open}
          className="icon-btn icon-btn-sm relative"
        >
          <Bell className="h-4 w-4" aria-hidden />
          {visible.length > 0 ? (
            <span className="absolute -end-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-surface">
              {visible.length > 99 ? '99+' : visible.length}
            </span>
          ) : null}
        </button>
      </Tip>
      {open ? (
        <>
          <button type="button" className="fixed inset-0 z-40 cursor-default" aria-label={t('close')} onClick={() => setOpen(false)} />
          <div className="pane-enter absolute bottom-10 start-0 z-50 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-line bg-surface p-2 shadow-[var(--shadow-lg)]">
            <p className="ds-label px-2 pb-1 pt-1.5">{t('reminderTitle')}</p>
            {visible.length === 0 ? (
              <p className="px-2 py-4 text-center text-[12px] text-muted">{t('reminderEmpty')}</p>
            ) : (
              <ul className="scrollbar-thin max-h-64 space-y-1 overflow-y-auto">
                {visible.map((item) => (
                  <li key={keyFor(item)} className="flex items-start gap-1.5 rounded-lg p-1.5 transition-colors hover:bg-surface-2">
                    <button
                      type="button"
                      onClick={() => {
                        useUiStore.getState().openNote(item.noteId);
                        useUiStore.getState().setMobilePanel('none');
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1 text-start"
                    >
                      <span className="block truncate text-[12px] font-semibold text-ink">{item.title || t('untitled')}</span>
                      <span className="mt-0.5 block text-[11px] leading-5 text-muted">
                        {item.kind === 'property' ? `${t('reminderProperty')} · ${item.label}` : t('reminderDue')}
                        {item.dueAt
                          ? ` · ${new Date(item.dueAt).toLocaleString(locale === 'fa' ? 'fa-IR' : 'en-US', { dateStyle: 'short', timeStyle: 'short' })}`
                          : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => dismiss(item)}
                      className="shrink-0 rounded-lg px-1.5 py-1 text-[11px] font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
                    >
                      {t('reminderDismiss')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}

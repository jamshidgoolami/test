'use client';

import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Clock3,
  FilePlus2,
  FileText,
  Keyboard,
  LayoutTemplate,
  Search,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useNoteActions } from '@/features/notes/hooks/use-note-actions';
import { useCanWriteNotes } from '@/features/notes/hooks/use-notes-permissions';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { formatDateTime, localToday } from '@/features/notes/lib/calendar';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { AppDialogKind } from './TopBar';
import type { NoteTemplateDTO } from '@/features/notes/lib/types';

interface WelcomeProps {
  onOpenDialog: (dialog: AppDialogKind | null) => void;
}

export function Welcome({ onOpenDialog }: WelcomeProps) {
  const { t, locale, calendar, isRtl } = useI18n();
  const { createNote, openDaily } = useNoteActions();
  const canWrite = useCanWriteNotes();
  const notes = useWorkspaceStore((state) => state.snapshot?.notes ?? []);
  const openNote = useUiStore((state) => state.openNote);
  const [busy, setBusy] = useState<'note' | 'daily' | string | null>(null);
  const [templates, setTemplates] = useState<NoteTemplateDTO[]>([]);

  useEffect(() => {
    let active = true;
    apiFetch<{ templates: NoteTemplateDTO[] }>('/api/negar/templates')
      .then((result) => {
        if (active) setTemplates(result.templates.slice(0, 4));
      })
      .catch(() => {
        // Templates are optional on the welcome screen.
      });
    return () => {
      active = false;
    };
  }, []);

  const startNote = async () => {
    if (busy) return;
    setBusy('note');
    try {
      await createNote(null);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusy(null);
    }
  };

  const startDaily = async () => {
    if (busy) return;
    setBusy('daily');
    try {
      await openDaily(localToday().date);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusy(null);
    }
  };

  const startFromTemplate = async (templateId: string) => {
    if (busy) return;
    setBusy(`template:${templateId}`);
    try {
      await createNote(null, { templateId });
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusy(null);
    }
  };

  const recent = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const Arrow = isRtl ? ArrowLeft : ArrowRight;

  return (
    <div className="canvas-dots scrollbar-thin h-full overflow-y-auto bg-surface px-4 py-10 sm:px-8 sm:py-14">
      <div className="pane-enter mx-auto w-full max-w-3xl">
        <div className="text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-primary-strong text-white shadow-lg shadow-primary/20 ring-1 ring-black/5">
            <Sparkles className="h-6 w-6" aria-hidden />
          </span>
          <h1 className="mt-5 text-[1.65rem] font-extrabold leading-[1.5] tracking-tight text-ink sm:text-[2rem]">
            {t('welcomeTitle')}
          </h1>
          <p className="mx-auto mt-2 max-w-md text-[13.5px] leading-7 text-muted">{t('welcomeBody')}</p>

          <div className="mt-7 flex flex-col items-stretch justify-center gap-2.5 sm:flex-row sm:items-center">
            {canWrite ? (
              <>
                <Button variant="primary" size="md" className="px-5" onClick={() => void startNote()} loading={busy === 'note'}>
                  {busy === 'note' ? null : <FilePlus2 className="h-4 w-4" aria-hidden />}
                  {t('welcomeCreateNote')}
                </Button>
                <Button variant="secondary" size="md" onClick={() => void startDaily()} loading={busy === 'daily'}>
                  {busy === 'daily' ? null : <CalendarDays className="h-4 w-4 text-primary" aria-hidden />}
                  {t('welcomeOpenDaily')}
                </Button>
              </>
            ) : null}
            <Button variant="ghost" size="md" onClick={() => onOpenDialog('search')}>
              <Search className="h-4 w-4 text-primary" aria-hidden />
              {t('welcomeQuickSearch')}
            </Button>
          </div>
        </div>

        <div className="mt-10 grid gap-4 md:grid-cols-2">
          <section className="ds-card overflow-hidden p-2.5">
            <div className="flex items-center gap-2 px-2 pb-1.5 pt-1">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary-soft text-primary">
                <Clock3 className="h-3.5 w-3.5" aria-hidden />
              </span>
              <h2 className="text-[13px] font-bold text-ink">{t('welcomeRecent')}</h2>
            </div>
            {recent.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-[12.5px] leading-6 text-muted">{t('welcomeNoRecent')}</p>
            ) : (
              <ul className="space-y-0.5">
                {recent.map((note) => (
                  <li key={note.id}>
                    <button
                      type="button"
                      onClick={() => openNote(note.id)}
                      className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start transition-colors hover:bg-surface-2"
                    >
                      {note.icon ? (
                        <span className="text-[15px] leading-none">{note.icon}</span>
                      ) : note.dailyDate ? (
                        <CalendarDays className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                        {note.title || t('untitled')}
                      </span>
                      <span className="shrink-0 text-[11.5px] text-muted tabular-nums transition-colors group-hover:text-ink/70">
                        {formatDateTime(note.updatedAt, locale, calendar)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ds-card overflow-hidden p-2.5">
            <div className="flex items-center justify-between gap-2 px-2 pb-1.5 pt-1">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary-soft text-primary">
                  <LayoutTemplate className="h-3.5 w-3.5" aria-hidden />
                </span>
                <h2 className="text-[13px] font-bold text-ink">{t('welcomeTemplates')}</h2>
              </div>
              {canWrite ? (
                <button
                  type="button"
                  onClick={() => onOpenDialog('templates')}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-primary transition-colors hover:bg-primary-soft"
                >
                  {t('welcomeManageTemplates')}
                  <Arrow className="h-3 w-3" aria-hidden />
                </button>
              ) : null}
            </div>
            {templates.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-[12.5px] leading-6 text-muted">{t('templateEmptyTitle')}</p>
            ) : (
              <ul className="grid grid-cols-1 gap-2 p-1 sm:grid-cols-2">
                {templates.map((template) => (
                  <li key={template.id}>
                    <div
                      aria-disabled={!canWrite}
                      onClick={() => { if (canWrite) void startFromTemplate(template.id); }}
                      role={canWrite ? 'button' : undefined}
                      tabIndex={canWrite ? 0 : undefined}
                      className={`ds-card-interactive h-full w-full rounded-xl border border-line bg-surface-2/40 p-3 text-start ${canWrite ? '' : 'cursor-default opacity-80'}`}
                    >
                      <span className="block truncate text-[12.5px] font-semibold text-ink">{template.name}</span>
                      <span className="mt-1 line-clamp-2 block text-[11.5px] leading-5 text-muted">
                        {template.description || t('templateDefaultName')}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="ds-card mx-auto mt-6 flex max-w-md items-start gap-2.5 px-4 py-3 text-start text-[12px] leading-6 text-muted">
          <Keyboard className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <p>{t('welcomeTip')}</p>
        </div>
      </div>
    </div>
  );
}

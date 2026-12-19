'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Command,
  FileText,
  Languages,
  LayoutTemplate,
  Monitor,
  Moon,
  MoreHorizontal,
  NotebookPen,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Sun,
  Table2,
  Tags,
  Trash2,
  Workflow,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/features/notes/components/ui/Dropdown';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useCanWriteNotes } from '@/features/notes/hooks/use-notes-permissions';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { applySettingsToDocument, nextThemeMode, resolveTheme, syncMainTheme } from '@/features/notes/lib/apply-settings';
import { cn, withViewTransition } from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { ReminderDTO, ThemeKind, UserSettingsDTO } from '@/features/notes/lib/types';

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function ReminderBell() {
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
          className="icon-btn relative"
        >
          <Bell className="h-[18px] w-[18px]" aria-hidden />
          {visible.length > 0 ? (
            <span className="absolute end-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-bold leading-none text-white ring-2 ring-surface">
              {visible.length > 99 ? '99+' : visible.length}
            </span>
          ) : null}
        </button>
      </Tip>
      {open ? (
        <>
          <button type="button" className="fixed inset-0 z-40 cursor-default" aria-label={t('close')} onClick={() => setOpen(false)} />
          <div className="pane-enter absolute end-0 top-12 z-50 w-80 max-w-[calc(100vw-1rem)] rounded-2xl border border-line bg-surface p-2 shadow-[var(--shadow-lg)]">
            <p className="ds-label px-2 pb-1 pt-1.5">{t('reminderTitle')}</p>
            {visible.length === 0 ? (
              <p className="px-2 py-5 text-center text-[12.5px] text-muted">{t('reminderEmpty')}</p>
            ) : (
              <ul className="scrollbar-thin max-h-72 space-y-1 overflow-y-auto">
                {visible.map((item) => (
                  <li key={keyFor(item)} className="flex items-start gap-1.5 rounded-xl p-2 transition-colors hover:bg-surface-2">
                    <button
                      type="button"
                      onClick={() => {
                        useUiStore.getState().openNote(item.noteId);
                        useUiStore.getState().setMobilePanel('none');
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1 text-start"
                    >
                      <span className="block truncate text-[12.5px] font-semibold text-ink">{item.title || t('untitled')}</span>
                      <span className="mt-0.5 block text-[11.5px] leading-5 text-muted">
                        {item.kind === 'property' ? `${t('reminderProperty')} · ${item.label}` : t('reminderDue')}
                        {item.dueAt
                          ? ` · ${new Date(item.dueAt).toLocaleString(locale === 'fa' ? 'fa-IR' : 'en-US', { dateStyle: 'short', timeStyle: 'short' })}`
                          : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => dismiss(item)}
                      className="shrink-0 rounded-lg px-1.5 py-1 text-[11.5px] font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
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

export type AppDialogKind = 'daily' | 'trash' | 'settings' | 'tags' | 'bases' | 'canvas' | 'search' | 'templates' | 'palette';

interface TopBarProps {
  dialog: AppDialogKind | null;
  onDialogChange: (dialog: AppDialogKind | null) => void;
}

type SectionKind = 'notes' | 'bases' | 'canvas';

export function TopBar({ dialog, onDialogChange }: TopBarProps) {
  const { t, locale } = useI18n();
  const canWrite = useCanWriteNotes();
  const trashCount = useWorkspaceStore((state) => state.snapshot?.trashCount ?? 0);
  const workspaceName = useWorkspaceStore((state) => state.snapshot?.workspace.name ?? '');
  const theme = useWorkspaceStore((state) => state.snapshot?.settings.theme ?? 'system');
  const treeVisible = useUiStore((state) => state.treeVisible);
  const infoVisible = useUiStore((state) => state.infoVisible);
  const mobilePanel = useUiStore((state) => state.mobilePanel);
  const [switchingLocale, setSwitchingLocale] = useState(false);
  const [switchingTheme, setSwitchingTheme] = useState(false);

  const openDialog = (next: AppDialogKind | null) => {
    withViewTransition(() => onDialogChange(next));
  };

  const isDesktop = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;

  const handleTreeToggle = () => {
    const ui = useUiStore.getState();
    if (isDesktop()) ui.toggleTree();
    else ui.setMobilePanel(ui.mobilePanel === 'tree' ? 'none' : 'tree');
  };

  const handleInfoToggle = () => {
    const ui = useUiStore.getState();
    if (isDesktop()) ui.toggleInfo();
    else ui.setMobilePanel(ui.mobilePanel === 'info' ? 'none' : 'info');
  };

  const toggleLocale = async () => {
    if (switchingLocale || !canWrite) return;
    setSwitchingLocale(true);
    try {
      const next = locale === 'fa' ? 'en' : 'fa';
      const settings = await apiFetch<UserSettingsDTO>('/api/negar/settings', {
        method: 'PUT',
        body: { locale: next },
      });
      useWorkspaceStore.getState().setSettings(settings);
      toast.success(t('settingsSavedToast'));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setSwitchingLocale(false);
    }
  };

  const toggleTheme = async () => {
    if (switchingTheme || !canWrite) return;
    const current = useWorkspaceStore.getState().snapshot?.settings;
    if (!current) return;
    setSwitchingTheme(true);
    const nextTheme: ThemeKind = nextThemeMode(current.theme);
    const optimistic: UserSettingsDTO = { ...current, theme: nextTheme };
    useWorkspaceStore.getState().setSettings(optimistic);
    applySettingsToDocument(optimistic);
    syncMainTheme(nextTheme);
    try {
      const settings = await apiFetch<UserSettingsDTO>('/api/negar/settings', {
        method: 'PUT',
        body: { theme: nextTheme },
      });
      useWorkspaceStore.getState().setSettings(settings);
      applySettingsToDocument(settings);
    } catch (error) {
      useWorkspaceStore.getState().setSettings(current);
      applySettingsToDocument(current);
      syncMainTheme(current.theme);
      toast.error(errorMessage(error, locale));
    } finally {
      setSwitchingTheme(false);
    }
  };

  const treeActive = mobilePanel === 'tree' ? true : treeVisible && mobilePanel === 'none';
  const infoActive = mobilePanel === 'info' ? true : infoVisible && mobilePanel === 'none';
  const activeSection: SectionKind = dialog === 'bases' ? 'bases' : dialog === 'canvas' ? 'canvas' : 'notes';

  const sections: Array<{ id: SectionKind; label: string; icon: React.ReactNode; dialog: AppDialogKind | null }> = [
    { id: 'notes', label: t('sectionNotes'), icon: <FileText className="h-3.5 w-3.5" aria-hidden />, dialog: null },
    ...(canWrite
      ? [
          { id: 'bases' as const, label: t('sectionBases'), icon: <Table2 className="h-3.5 w-3.5" aria-hidden />, dialog: 'bases' as const },
          { id: 'canvas' as const, label: t('sectionCanvas'), icon: <Workflow className="h-3.5 w-3.5" aria-hidden />, dialog: 'canvas' as const },
        ]
      : []),
  ];

  const themeIcon =
    theme === 'system' ? (
      <Monitor className="h-[18px] w-[18px]" aria-hidden />
    ) : resolveTheme(theme) === 'dark' ? (
      <Sun className="h-[18px] w-[18px]" aria-hidden />
    ) : (
      <Moon className="h-[18px] w-[18px]" aria-hidden />
    );

  const themeLabel =
    theme === 'system' ? t('themeSystem') : theme === 'dark' ? t('settingsThemeDark') : t('settingsThemeLight');

  return (
    <header className="no-print relative z-30 flex h-[52px] shrink-0 items-center gap-1 border-b border-line bg-surface/95 px-2 backdrop-blur supports-[backdrop-filter]:bg-surface/85 sm:gap-1.5 sm:px-4">
      <Tip label={t('toggleTree')}>
        <button
          type="button"
          onClick={handleTreeToggle}
          aria-label={t('toggleTree')}
          aria-pressed={treeActive}
          className="icon-btn"
        >
          <PanelRight className="h-[18px] w-[18px] rtl:block ltr:hidden" aria-hidden />
          <PanelLeft className="hidden h-[18px] w-[18px] ltr:block" aria-hidden />
        </button>
      </Tip>

      <div className="mx-0.5 flex min-w-0 items-center gap-2 sm:mx-1">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.65rem] bg-gradient-to-br from-primary to-primary-strong text-white shadow-sm ring-1 ring-black/5">
          <NotebookPen className="h-4 w-4" aria-hidden />
        </span>
        <div className="hidden min-w-0 items-center gap-2 sm:flex">
          <span className="text-[15px] font-extrabold leading-5 tracking-tight text-ink">{t('appName')}</span>
          {workspaceName ? (
            <span className="hidden max-w-[170px] truncate rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11.5px] font-medium leading-5 text-muted xl:inline-block">
              {workspaceName}
            </span>
          ) : null}
        </div>
      </div>

      {/* Section switcher */}
      <nav
        aria-label={t('appName')}
        className="ms-1 hidden items-center gap-0.5 rounded-xl border border-line/70 bg-surface-2/70 p-1 sm:flex"
      >
        {sections.map((section) => {
          const active = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => openDialog(section.id === 'notes' && !['bases', 'canvas'].includes(dialog ?? '') ? dialog : section.dialog)}
              className={cn(
                'flex h-7.5 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-all duration-150',
                active
                  ? 'bg-surface font-semibold text-primary-strong shadow-sm ring-1 ring-line/60'
                  : 'text-muted hover:bg-surface/60 hover:text-ink',
              )}
            >
              {section.icon}
              <span className="hidden md:inline">{section.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="ms-auto flex items-center gap-0.5 sm:gap-1">
        {/* Search trigger */}
        <button
          type="button"
          onClick={() => openDialog('search')}
          aria-label={t('searchButton')}
          className="group flex h-9 w-9 items-center justify-center gap-2 rounded-xl border border-line bg-surface-2/50 px-0 text-[12.5px] text-muted transition-colors duration-150 hover:border-line-strong hover:bg-surface hover:text-ink sm:w-48 sm:justify-start sm:px-2.5 lg:w-60 xl:w-72"
        >
          <Search className="h-4 w-4 shrink-0 transition-colors group-hover:text-primary" aria-hidden />
          <span className="hidden flex-1 truncate text-start sm:inline">{t('searchButton')}</span>
          <kbd className="ds-kbd hidden shrink-0 xl:inline-flex">⌘⇧F</kbd>
        </button>

        <ReminderBell />

        <Tip label={t('commandPalette')}>
          <button
            type="button"
            onClick={() => openDialog('palette')}
            aria-label={t('commandPalette')}
            className="icon-btn hidden sm:inline-flex"
          >
            <Command className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </Tip>

        <Tip label={`${t('toggleTheme')} — ${themeLabel}`}>
          <button
            type="button"
            onClick={() => void toggleTheme()}
            disabled={switchingTheme}
            aria-label={t('toggleTheme')}
            aria-pressed={resolveTheme(theme) === 'dark'}
            className="icon-btn"
          >
            {themeIcon}
          </button>
        </Tip>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={t('moreMenu')} className="icon-btn">
              <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {canWrite ? (
              <>
                <DropdownMenuItem icon={<LayoutTemplate className="h-4 w-4" />} onSelect={() => openDialog('templates')}>
                  {t('templates')}
                </DropdownMenuItem>
                <DropdownMenuItem icon={<CalendarDays className="h-4 w-4" />} onSelect={() => openDialog('daily')}>
                  {t('dailyNotes')}
                </DropdownMenuItem>
                <DropdownMenuItem icon={<Tags className="h-4 w-4" />} onSelect={() => openDialog('tags')}>
                  {t('tagsManager')}
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuItem icon={<Trash2 className="h-4 w-4" />} onSelect={() => openDialog('trash')}>
              {t('trash')}
              {trashCount > 0 ? (
                <span className="ms-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-surface-2 px-1.5 text-[11px] font-semibold text-muted">
                  {trashCount}
                </span>
              ) : null}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={<Command className="h-4 w-4" />} onSelect={() => openDialog('palette')}>
              {t('commandPalette')}
            </DropdownMenuItem>
            {canWrite ? (
              <>
                <DropdownMenuItem
                  icon={<Languages className="h-4 w-4" />}
                  disabled={switchingLocale}
                  onSelect={() => void toggleLocale()}
                >
                  {locale === 'fa' ? 'English' : 'فارسی'}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={<Settings className="h-4 w-4" />} onSelect={() => openDialog('settings')}>
                  {t('settings')}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>

        <span className="mx-0.5 hidden h-5 w-px bg-line sm:block" aria-hidden />

        <Tip label={t('toggleInfo')}>
          <button
            type="button"
            onClick={handleInfoToggle}
            aria-label={t('toggleInfo')}
            aria-pressed={infoActive}
            className="icon-btn"
          >
            <PanelLeft className="h-[18px] w-[18px] rtl:block ltr:hidden" aria-hidden />
            <PanelRight className="hidden h-[18px] w-[18px] ltr:block" aria-hidden />
          </button>
        </Tip>
      </div>
    </header>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CalendarRange,
  Database,
  Download,
  FileArchive,
  FileText,
  HardDriveDownload,
  Languages,
  Loader2,
  Palette,
  PencilLine,
  Settings,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, labelClass, selectClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { ACCENT_COLORS, applySettingsToDocument, syncMainTheme } from '@/features/notes/lib/apply-settings';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type {
  AccentColorKind,
  CalendarKind,
  DateFormatKind,
  DensityKind,
  EditorMode,
  EditorTextDirection,
  FontFamilyKind,
  Locale,
  ThemeKind,
  UserSettingsDTO,
} from '@/features/notes/lib/types';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type SettingsTab = 'appearance' | 'editor' | 'language' | 'data';

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function fileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // fall through
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] || fallback;
}

function RangeField({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  format,
  onCommit,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  format?: (value: number) => string;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-medium text-ink">
          {label}
        </label>
        <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[12.5px] font-semibold tabular-nums text-muted" dir="ltr">
          {format ? format(draft) : `${draft}${suffix ?? ''}`}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={commit}
        onTouchEnd={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="ds-range"
      />
    </div>
  );
}

function Toggle({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-1 py-1.5">
      <span className="text-[13px] font-medium text-ink">{label}</span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5.5 w-10 shrink-0 rounded-full transition-colors duration-200 ${checked ? 'bg-primary' : 'bg-line-strong'}`}
      >
        <span
          className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-all duration-200 ${
            checked ? 'start-[1.15rem]' : 'start-0.5'
          }`}
        />
      </button>
    </label>
  );
}

function SectionCard({
  icon,
  title,
  children,
  hint,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <section className="ds-card p-4">
      <div className="mb-3.5 flex items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
          {icon}
        </span>
        <h3 className="text-[13.5px] font-bold text-ink">{title}</h3>
      </div>
      <div className="space-y-3">{children}</div>
      {hint ? <p className="mt-3 text-[12.5px] leading-5 text-muted">{hint}</p> : null}
    </section>
  );
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const { t, locale, calendar } = useI18n();
  const settings = useWorkspaceStore((state) => state.snapshot?.settings ?? null);
  const folders = useWorkspaceStore((state) => state.snapshot?.folders ?? []);
  const treeWidth = useUiStore((state) => state.treeWidth);
  const infoWidth = useUiStore((state) => state.infoWidth);
  const setTreeWidth = useUiStore((state) => state.setTreeWidth);
  const setInfoWidth = useUiStore((state) => state.setInfoWidth);

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [busyAction, setBusyAction] = useState<'backup' | 'restore' | 'zip' | 'workspace' | 'import' | null>(null);
  const [importFolderId, setImportFolderId] = useState<string>('');
  const [pendingRestore, setPendingRestore] = useState<{ fileName: string; backup: Record<string, unknown> } | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const pendingPatchRef = useRef<Partial<UserSettingsDTO>>({});

  const update = async (patch: Partial<UserSettingsDTO>) => {
    const current = useWorkspaceStore.getState().snapshot?.settings;
    if (!current) return;
    const optimistic = { ...current, ...patch };
    useWorkspaceStore.getState().setSettings(optimistic);
    applySettingsToDocument(optimistic);
    if (patch.theme) syncMainTheme(patch.theme);
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      // Serialise saves: each round sends all patches collected while the previous one was running.
      while (Object.keys(pendingPatchRef.current).length > 0) {
        const body = pendingPatchRef.current;
        pendingPatchRef.current = {};
        const saved = await apiFetch<UserSettingsDTO>('/api/negar/settings', { method: 'PUT', body });
        useWorkspaceStore.getState().setSettings(saved);
        applySettingsToDocument(saved);
      }
    } catch (error) {
      toast.error(errorMessage(error, locale));
      try {
        await useWorkspaceStore.getState().refresh();
      } catch {
        // keep the optimistic values until the next reload
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const refreshAfterDataChange = async () => {
    try {
      await useWorkspaceStore.getState().refresh();
    } catch {
      // The dialog content still shows local state; a reload fixes the snapshot.
    }
  };

  const handleBackupDownload = async () => {
    if (busyAction) return;
    setBusyAction('backup');
    try {
      const response = await fetch('/api/negar/backup', { cache: 'no-store' });
      if (!response.ok) throw new Error('backup failed');
      const blob = await response.blob();
      const name = fileNameFromDisposition(
        response.headers.get('Content-Disposition'),
        `negar-backup-${new Date().toISOString().slice(0, 10)}.json`,
      );
      downloadBlob(blob, name);
      toast.success(t('settingsDownloadBackup'));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkdownZip = async () => {
    if (busyAction) return;
    setBusyAction('zip');
    try {
      const response = await fetch('/api/negar/export/markdown', { cache: 'no-store' });
      if (!response.ok) throw new Error('export failed');
      const blob = await response.blob();
      const name = fileNameFromDisposition(
        response.headers.get('Content-Disposition'),
        `negar-markdown-${new Date().toISOString().slice(0, 10)}.zip`,
      );
      downloadBlob(blob, name);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusyAction(null);
    }
  };

  const handleWorkspaceZip = async () => {
    if (busyAction) return;
    setBusyAction('workspace');
    try {
      const response = await fetch('/api/negar/export/workspace', { cache: 'no-store' });
      if (!response.ok) throw new Error('export failed');
      const blob = await response.blob();
      const name = fileNameFromDisposition(
        response.headers.get('Content-Disposition'),
        `negar-workspace-${new Date().toISOString().slice(0, 10)}.zip`,
      );
      downloadBlob(blob, name);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (!parsed || parsed.format !== 'negar-backup-v1') {
        toast.error(t('settingsBackupInvalid'));
        return;
      }
      setPendingRestore({ fileName: file.name, backup: parsed });
      setRestoreMode('merge');
    } catch {
      toast.error(t('settingsBackupInvalid'));
    }
  };

  const handleRestoreConfirm = async () => {
    if (!pendingRestore || busyAction) return;
    setBusyAction('restore');
    try {
      const result = await apiFetch<{ restored: { notes: number; folders: number } }>('/api/negar/backup/restore', {
        method: 'POST',
        body: { mode: restoreMode, backup: pendingRestore.backup },
      });
      setPendingRestore(null);
      await refreshAfterDataChange();
      toast.success(t('settingsRestoreDone', { notes: result.restored.notes, folders: result.restored.folders }));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || busyAction) return;
    setBusyAction('import');
    let imported = 0;
    let failed = 0;
    try {
      const { htmlToImportPayload, markdownToImportPayload } = await import('@/features/notes/lib/import-client');
      const files = Array.from(fileList);
      for (const file of files) {
        if (/\.zip$/i.test(file.name)) {
          try {
            const JSZip = (await import('jszip')).default;
            const archive = await JSZip.loadAsync(await file.arrayBuffer());
            const entries: Array<{ path: string; title: string; contentJson: Record<string, unknown>; contentHtml: string }> = [];
            const archiveFiles = Object.values(archive.files).filter(
              (entry) =>
                !entry.dir &&
                /\.(md|markdown|txt|html|htm)$/i.test(entry.name) &&
                !/(^|\/)(__MACOSX|\.git|\.obsidian|node_modules)\//.test(entry.name),
            );
            for (const entry of archiveFiles.slice(0, 500)) {
              const text = await entry.async('string');
              const isHtml = /\.html?$/i.test(entry.name);
              const payload = isHtml ? htmlToImportPayload(text) : markdownToImportPayload(text);
              const base = entry.name.split('/').pop() ?? entry.name;
              entries.push({
                path: entry.name,
                title: base.replace(/\.(md|markdown|txt|html|htm)$/i, '').trim() || t('untitled'),
                contentJson: payload.contentJson,
                contentHtml: payload.contentHtml,
              });
            }
            if (entries.length === 0) {
              toast.error(t('importEmpty'));
              continue;
            }
            for (let index = 0; index < entries.length; index += 50) {
              const chunk = entries.slice(index, index + 50);
              const result = await apiFetch<{ imported: number }>('/api/negar/import/batch', {
                method: 'POST',
                body: { entries: chunk, preserveFolders: true },
              });
              imported += result.imported;
            }
          } catch {
            failed += 1;
          }
          continue;
        }
        try {
          const isHtml = /\.html?$/i.test(file.name);
          const payload = isHtml
            ? htmlToImportPayload(await file.text())
            : markdownToImportPayload(await file.text());
          const title = file.name.replace(/\.(md|markdown|txt|html|htm)$/i, '').trim() || t('untitled');
          await apiFetch('/api/negar/import/markdown', {
            method: 'POST',
            body: {
              title,
              folderId: importFolderId || null,
              contentJson: payload.contentJson,
              contentHtml: payload.contentHtml,
            },
          });
          imported += 1;
        } catch {
          failed += 1;
        }
      }
      await refreshAfterDataChange();
      if (imported > 0) toast.success(t('importBatchSuccess', { count: imported }));
      if (failed > 0) toast.error(t('settingsImportFailed'));
    } finally {
      setBusyAction(null);
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  if (!settings) return null;

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'appearance', label: t('settingsSectionsAppearance'), icon: <Palette className="h-3.5 w-3.5" aria-hidden /> },
    { id: 'editor', label: t('settingsSectionsEditor'), icon: <PencilLine className="h-3.5 w-3.5" aria-hidden /> },
    { id: 'language', label: t('settingsSectionsLanguage'), icon: <Languages className="h-3.5 w-3.5" aria-hidden /> },
    { id: 'data', label: t('settingsSectionsData'), icon: <Database className="h-3.5 w-3.5" aria-hidden /> },
  ];

  const segmented = <T extends string>(
    value: T,
    options: Array<{ value: T; label: string }>,
    onSelect: (value: T) => void,
  ) => (
    <div className="segmented" role="group">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onSelect(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!busyAction) onOpenChange(next);
      }}
      title={t('settingsTitle')}
      description={t('settingsDescription')}
      size="lg"
      headerIcon={<Settings className="h-4.5 w-4.5" aria-hidden />}
      footer={
        <>
          {saving ? (
            <span className="me-auto flex items-center gap-1.5 text-[12.5px] text-muted">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              {t('baseSaving')}
            </span>
          ) : null}
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={Boolean(busyAction)}>
            {t('close')}
          </Button>
        </>
      }
    >
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-line/60 bg-surface-2 p-1 sm:flex sm:flex-wrap" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-medium transition-colors duration-150 sm:flex-1 ${
              tab === item.id
                ? 'bg-surface text-primary-strong shadow-sm ring-1 ring-line/60'
                : 'text-muted hover:text-ink'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'appearance' ? (
        <div className="space-y-4">
          <SectionCard icon={<Palette className="h-4 w-4" aria-hidden />} title={t('settingsTheme')}>
            <div className="space-y-3">
              {segmented<ThemeKind>(
                settings.theme,
                [
                  { value: 'light', label: t('settingsThemeLight') },
                  { value: 'dark', label: t('settingsThemeDark') },
                  { value: 'system', label: t('themeSystem') },
                ],
                (value) => void update({ theme: value }),
              )}
              <div>
                <span className={labelClass}>{t('settingsAccent')}</span>
                <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label={t('settingsAccent')}>
                  {ACCENT_COLORS.map((accent) => {
                    const swatch: Record<AccentColorKind, string> = {
                      teal: '#0f766e',
                      indigo: '#4f46e5',
                      rose: '#e11d48',
                      amber: '#b45309',
                      emerald: '#059669',
                    };
                    const active = settings.accentColor === accent.value;
                    return (
                      <button
                        key={accent.value}
                        type="button"
                        aria-pressed={active}
                        title={locale === 'fa' ? accent.labelFa : accent.labelEn}
                        onClick={() => void update({ accentColor: accent.value })}
                        className={`flex items-center gap-1.5 rounded-xl border px-2 py-1.5 text-[12px] font-medium transition ${
                          active
                            ? 'border-primary bg-primary-soft text-primary-strong'
                            : 'border-line bg-surface text-muted hover:border-primary/40 hover:text-ink'
                        }`}
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full"
                          style={{ backgroundColor: swatch[accent.value] }}
                          aria-hidden
                        />
                        {locale === 'fa' ? accent.labelFa : accent.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <span className={labelClass}>{t('settingsDensity')}</span>
                <div className="mt-1.5">
                  {segmented<DensityKind>(
                    settings.density,
                    [
                      { value: 'comfortable', label: t('densityComfortable') },
                      { value: 'compact', label: t('densityCompact') },
                    ],
                    (value) => void update({ density: value }),
                  )}
                </div>
              </div>
              <div>
                <label htmlFor="settings-font-family" className={labelClass}>
                  {t('settingsFontFamily')}
                </label>
                <select
                  id="settings-font-family"
                  className={selectClass}
                  value={settings.fontFamily}
                  onChange={(event) => void update({ fontFamily: event.target.value as FontFamilyKind })}
                >
                  <option value="vazirmatn">{t('settingsFontVazir')}</option>
                  <option value="inter">{t('settingsFontInter')}</option>
                  <option value="system">{t('settingsFontSystem')}</option>
                </select>
              </div>
              <RangeField
                id="settings-font-size"
                label={t('settingsFontSize')}
                value={settings.fontSize}
                min={12}
                max={24}
                suffix=" px"
                onCommit={(value) => void update({ fontSize: value })}
              />
              <RangeField
                id="settings-content-width"
                label={t('settingsContentWidth')}
                value={settings.contentWidth}
                min={560}
                max={1200}
                step={20}
                suffix=" px"
                onCommit={(value) => void update({ contentWidth: value })}
              />
            </div>
          </SectionCard>

          <SectionCard icon={<Palette className="h-4 w-4" aria-hidden />} title={t('settingsPanels')}>
            <RangeField
              id="settings-tree-width"
              label={t('settingsTreeWidth')}
              value={treeWidth}
              min={232}
              max={460}
              step={4}
              suffix=" px"
              onCommit={(value) => setTreeWidth(value)}
            />
            <RangeField
              id="settings-info-width"
              label={t('settingsInfoWidth')}
              value={infoWidth}
              min={264}
              max={440}
              step={4}
              suffix=" px"
              onCommit={(value) => setInfoWidth(value)}
            />
          </SectionCard>
        </div>
      ) : null}

      {tab === 'editor' ? (
        <div className="space-y-4">
          <SectionCard icon={<PencilLine className="h-4 w-4" aria-hidden />} title={t('settingsEditor')}>
            <div className="space-y-3">
              <div>
                <p className={labelClass}>{t('settingsDefaultMode')}</p>
                {segmented<EditorMode>(
                  settings.editorModeDefault,
                  [
                    { value: 'edit', label: t('modeEdit') },
                    { value: 'source', label: t('modeSource') },
                    { value: 'read', label: t('modeRead') },
                  ],
                  (value) => void update({ editorModeDefault: value }),
                )}
              </div>
              <div>
                <p className={labelClass}>{t('settingsTextDirection')}</p>
                {segmented<EditorTextDirection>(
                  settings.textDirection,
                  [
                    { value: 'auto', label: t('settingsDirAuto') },
                    { value: 'rtl', label: t('settingsDirRtl') },
                    { value: 'ltr', label: t('settingsDirLtr') },
                  ],
                  (value) => void update({ textDirection: value }),
                )}
                <p className="mt-1.5 text-[12.5px] leading-5 text-muted">{t('settingsDirectionHint')}</p>
              </div>
              <div className="border-t border-line pt-1">
                <Toggle
                  id="settings-show-toolbar"
                  label={t('settingsShowToolbar')}
                  checked={settings.showToolbar}
                  onChange={(value) => void update({ showToolbar: value })}
                />
              </div>
            </div>
          </SectionCard>

          <SectionCard icon={<PencilLine className="h-4 w-4" aria-hidden />} title={t('settingsAutosave')}>
            <Toggle
              id="settings-autosave-enabled"
              label={t('settingsAutosaveEnabled')}
              checked={settings.autosaveEnabled}
              onChange={(value) => void update({ autosaveEnabled: value })}
            />
            <RangeField
              id="settings-autosave-delay"
              label={t('settingsAutosaveDelay')}
              value={settings.autosaveDelay}
              min={300}
              max={5000}
              step={100}
              suffix=" ms"
              onCommit={(value) => void update({ autosaveDelay: value })}
            />
            <p className="text-[12.5px] leading-5 text-muted">{t('settingsAutosaveDelayHint')}</p>
          </SectionCard>
        </div>
      ) : null}

      {tab === 'language' ? (
        <div className="space-y-4">
          <SectionCard icon={<Languages className="h-4 w-4" aria-hidden />} title={t('settingsLanguage')}>
            <select
              id="settings-language"
              className={selectClass}
              value={locale}
              onChange={(event) => void update({ locale: event.target.value as Locale })}
            >
              <option value="fa">{t('settingsLanguageFa')}</option>
              <option value="en">{t('settingsLanguageEn')}</option>
            </select>
          </SectionCard>

          <SectionCard
            icon={<CalendarRange className="h-4 w-4" aria-hidden />}
            title={t('settingsCalendar')}
            hint={t('settingsCalendarHint')}
          >
            <select
              id="settings-calendar"
              className={selectClass}
              value={calendar}
              onChange={(event) => void update({ calendar: event.target.value as CalendarKind })}
            >
              <option value="jalali">{t('settingsCalendarJalali')}</option>
              <option value="gregorian">{t('settingsCalendarGregorian')}</option>
            </select>
            <div>
              <label htmlFor="settings-date-format" className={labelClass}>
                {t('settingsDateFormat')}
              </label>
              <select
                id="settings-date-format"
                className={selectClass}
                value={settings.dateFormat}
                onChange={(event) => void update({ dateFormat: event.target.value as DateFormatKind })}
              >
                <option value="short">{t('settingsDateShort')}</option>
                <option value="medium">{t('settingsDateMedium')}</option>
                <option value="long">{t('settingsDateLong')}</option>
              </select>
            </div>
          </SectionCard>
        </div>
      ) : null}

      {tab === 'data' ? (
        <div className="space-y-4">
          <SectionCard
            icon={<HardDriveDownload className="h-4 w-4" aria-hidden />}
            title={`${t('settingsDownloadBackup')} · ${t('settingsExportMarkdownZip')}`}
            hint={t('settingsDataHint')}
          >
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => void handleBackupDownload()} loading={busyAction === 'backup'} disabled={Boolean(busyAction)}>
                <Download className="h-4 w-4" aria-hidden />
                {t('settingsDownloadBackup')}
              </Button>
              <Button variant="secondary" onClick={() => void handleMarkdownZip()} loading={busyAction === 'zip'} disabled={Boolean(busyAction)}>
                <FileArchive className="h-4 w-4" aria-hidden />
                {t('settingsExportMarkdownZip')}
              </Button>
              <Button variant="secondary" onClick={() => void handleWorkspaceZip()} loading={busyAction === 'workspace'} disabled={Boolean(busyAction)}>
                <FileArchive className="h-4 w-4" aria-hidden />
                {t('exportWorkspace')}
              </Button>
            </div>
            <p className="mt-1.5 text-[12.5px] leading-5 text-muted">{t('exportWorkspaceHint')}</p>
          </SectionCard>

          <SectionCard icon={<Upload className="h-4 w-4" aria-hidden />} title={t('settingsRestoreBackup')}>
            <input
              ref={restoreInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                void handleRestoreFile(event.target.files?.[0] ?? null);
                event.target.value = '';
              }}
            />
            <Button
              variant="secondary"
              onClick={() => restoreInputRef.current?.click()}
              disabled={Boolean(busyAction)}
            >
              <Upload className="h-4 w-4" aria-hidden />
              {t('settingsRestoreBackup')}
            </Button>
            {pendingRestore ? (
              <div className="rounded-xl border border-warning/40 bg-[color-mix(in_srgb,var(--warning)_8%,transparent)] p-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <ShieldAlert className="h-4 w-4 text-warning" aria-hidden />
                  {t('settingsRestoreConfirmTitle')} — <span dir="ltr">{pendingRestore.fileName}</span>
                </p>
                <p className="mt-1 text-[12.5px] leading-5 text-muted">{t('settingsRestoreConfirmBody')}</p>
                <div className="mt-2 space-y-1.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === 'merge'}
                      onChange={() => setRestoreMode('merge')}
                    />
                    {t('settingsRestoreMerge')}
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === 'replace'}
                      onChange={() => setRestoreMode('replace')}
                    />
                    {t('settingsRestoreReplace')}
                  </label>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant={restoreMode === 'replace' ? 'danger' : 'primary'}
                    size="sm"
                    onClick={() => void handleRestoreConfirm()}
                    loading={busyAction === 'restore'}
                    disabled={Boolean(busyAction)}
                  >
                    {t('settingsRestoreConfirmTitle')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setPendingRestore(null)} disabled={Boolean(busyAction)}>
                    {t('cancel')}
                  </Button>
                </div>
              </div>
            ) : null}
          </SectionCard>

          <SectionCard icon={<FileText className="h-4 w-4" aria-hidden />} title={t('settingsImportMarkdown')} hint={t('importFormats')}>
            <div>
              <label htmlFor="settings-import-folder" className={labelClass}>
                {t('baseScopeFolder')}
              </label>
              <select
                id="settings-import-folder"
                className={selectClass}
                value={importFolderId}
                onChange={(event) => setImportFolderId(event.target.value)}
              >
                <option value="">{t('baseScopeAll')}</option>
                {folders
                  .filter((folder) => !folder.systemKey || folder.systemKey === 'inbox')
                  .map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
              </select>
            </div>
            <input
              ref={importInputRef}
              type="file"
              accept=".md,.markdown,.txt,.html,.htm,.zip,text/markdown,text/html,application/zip"
              multiple
              className="hidden"
              onChange={(event) => void handleImportFiles(event.target.files)}
            />
            <Button
              variant="secondary"
              onClick={() => importInputRef.current?.click()}
              loading={busyAction === 'import'}
              disabled={Boolean(busyAction)}
            >
              <FileText className="h-4 w-4" aria-hidden />
              {busyAction === 'import' ? t('settingsImporting') : t('settingsImportMarkdown')}
            </Button>
          </SectionCard>

          <SectionCard
            icon={<Database className="h-4 w-4" aria-hidden />}
            title={t('settingsRetention')}
            hint={t('settingsRetentionHint')}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="settings-retention-count" className={labelClass}>
                  {t('settingsVersionCount')}
                </label>
                <input
                  id="settings-retention-count"
                  type="number"
                  min={0}
                  max={1000}
                  dir="ltr"
                  className="field-input"
                  value={settings.versionRetentionCount}
                  onChange={(event) => {
                    const value = Math.max(0, Math.min(1000, Math.round(Number(event.target.value) || 0)));
                    void update({ versionRetentionCount: value });
                  }}
                />
                <p className="mt-1 text-[12px] text-muted">
                  {settings.versionRetentionCount === 0 ? t('settingsVersionUnlimited') : null}
                </p>
              </div>
              <div>
                <label htmlFor="settings-retention-days" className={labelClass}>
                  {t('settingsVersionDays')}
                </label>
                <input
                  id="settings-retention-days"
                  type="number"
                  min={0}
                  max={3650}
                  dir="ltr"
                  className="field-input"
                  value={settings.versionRetentionDays}
                  onChange={(event) => {
                    const value = Math.max(0, Math.min(3650, Math.round(Number(event.target.value) || 0)));
                    void update({ versionRetentionDays: value });
                  }}
                />
                <p className="mt-1 text-[12px] text-muted">
                  {settings.versionRetentionDays === 0 ? t('settingsVersionUnlimited') : null}
                </p>
              </div>
            </div>
          </SectionCard>
        </div>
      ) : null}
    </Modal>
  );
}

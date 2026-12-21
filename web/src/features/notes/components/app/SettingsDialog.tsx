'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CalendarRange,
  Languages,
  Loader2,
  Palette,
  PencilLine,
  Settings,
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
  UserSettingsDTO,
} from '@/features/notes/lib/types';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Renders the settings content directly (used inside the main Settings page). */
  inline?: boolean;
}

type SettingsTab = 'appearance' | 'editor' | 'language';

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

export function SettingsDialog({ open, onOpenChange, inline = false }: SettingsDialogProps) {
  const { t, locale, calendar } = useI18n();
  const settings = useWorkspaceStore((state) => state.snapshot?.settings ?? null);
  const treeWidth = useUiStore((state) => state.treeWidth);
  const infoWidth = useUiStore((state) => state.infoWidth);
  const setTreeWidth = useUiStore((state) => state.setTreeWidth);
  const setInfoWidth = useUiStore((state) => state.setInfoWidth);

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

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

  if (!settings) return null;

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'appearance', label: t('settingsSectionsAppearance'), icon: <Palette className="h-3.5 w-3.5" aria-hidden /> },
    { id: 'editor', label: t('settingsSectionsEditor'), icon: <PencilLine className="h-3.5 w-3.5" aria-hidden /> },
    { id: 'language', label: t('settingsSectionsLanguage'), icon: <Languages className="h-3.5 w-3.5" aria-hidden /> },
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

  const panel = (
    <>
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
          <SectionCard icon={<Palette className="h-4 w-4" aria-hidden />} title={t('settingsAccent')}>
            <div className="space-y-3">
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

    </>
  );

  if (inline) {
    return <div className="ngr space-y-1">{panel}</div>;
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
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
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('close')}
          </Button>
        </>
      }
    >
      {panel}
    </Modal>
  );
}

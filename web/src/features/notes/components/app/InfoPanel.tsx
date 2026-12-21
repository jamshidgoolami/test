'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Bell,
  Bookmark,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Check,
  Clock3,
  Download,
  FileCode2,
  Link2,
  Printer,
  Eye,
  FileDown,
  FileText,
  FolderOpen,
  GitCompare,
  ImagePlus,
  Image as ImageIcon,
  History,
  Loader2,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Smile,
  Tag as TagIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button, inputClass, labelClass, selectClass } from '@/features/notes/components/ui/Button';
import { ConfirmDialog } from '@/features/notes/components/ui/ConfirmDialog';
import { Modal } from '@/features/notes/components/ui/Modal';
import { NoteIcon } from '@/features/notes/components/ui/NoteIcon';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { TagManagerDialog } from './TagManagerDialog';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { formatDateOnly, formatDateTime, formatStoredDate } from '@/features/notes/lib/calendar';
import { NOTE_ICON_GROUPS, noteIconValue } from '@/features/notes/lib/note-icons';
import { cn, folderPathNames, formatBytes } from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import { useNoteCacheStore } from '@/features/notes/stores/note-cache-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { TranslationKey } from '@/features/notes/lib/i18n';
import type {
  AttachmentDTO,
  BacklinkDTO,
  NoteDetailDTO,
  NotePropertyDTO,
  NoteVersionDTO,
  NoteVersionDetailDTO,
  PropertyDefinitionDTO,
  PropertyTypeDTO,
  TagDTO,
} from '@/features/notes/lib/types';

const PROPERTY_TYPE_KEYS: Record<PropertyTypeDTO, TranslationKey> = {
  text: 'typeText',
  number: 'typeNumber',
  date: 'typeDate',
  checkbox: 'typeCheckbox',
  select: 'typeSelect',
  multiselect: 'typeMultiselect',
  url: 'typeUrl',
};

const CHANGE_TYPE_KEYS: Record<NoteVersionDTO['changeType'], TranslationKey> = {
  create: 'versionChangeCreate',
  autosave: 'versionChangeAutosave',
  manual: 'versionChangeManual',
  restore: 'versionChangeRestore',
  overwrite: 'versionChangeOverwrite',
};

interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** Line-based diff (LCS) used by the version comparison view; falls back to a block replace for huge inputs. */
function computeLineDiff(oldLines: string[], newLines: string[]): DiffLine[] {
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const a = oldLines.slice(prefix, oldLines.length - suffix);
  const b = newLines.slice(prefix, newLines.length - suffix);
  const result: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) result.push({ kind: 'same', text: oldLines[i] });
  if (a.length * b.length > 400_000) {
    for (const line of a) result.push({ kind: 'removed', text: line });
    for (const line of b) result.push({ kind: 'added', text: line });
  } else {
    const n = a.length;
    const m = b.length;
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i * width + j] =
          a[i] === b[j]
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        result.push({ kind: 'same', text: a[i] });
        i += 1;
        j += 1;
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
        result.push({ kind: 'removed', text: a[i] });
        i += 1;
      } else {
        result.push({ kind: 'added', text: b[j] });
        j += 1;
      }
    }
    while (i < n) {
      result.push({ kind: 'removed', text: a[i] });
      i += 1;
    }
    while (j < m) {
      result.push({ kind: 'added', text: b[j] });
      j += 1;
    }
  }
  for (let i = oldLines.length - suffix; i < oldLines.length; i += 1) result.push({ kind: 'same', text: oldLines[i] });
  return result;
}

function exportFileName(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // ignore malformed header
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] || fallback;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* -------------------------------------------------------------------------- */
/*                          Property value editor                             */
/* -------------------------------------------------------------------------- */

interface PropertyValueEditorProps {
  noteId: string;
  property: NotePropertyDTO;
  onUpdated: (property: NotePropertyDTO) => void;
}

function PropertyValueEditor({ noteId, property, onUpdated }: PropertyValueEditorProps) {
  const { t, locale, calendar } = useI18n();
  const [saving, setSaving] = useState(false);

  const currentText = () => {
    if (property.value === null || property.value === undefined) return '';
    if (typeof property.value === 'string') return property.value;
    if (typeof property.value === 'number' || typeof property.value === 'boolean') return String(property.value);
    return '';
  };
  const [local, setLocal] = useState(currentText);

  useEffect(() => {
    setLocal(currentText());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [property.value]);

  const commit = async (value: unknown) => {
    if (saving) return;
    setSaving(true);
    try {
      const { property: updated } = await apiFetch<{ property: NotePropertyDTO }>(
        `/api/negar/notes/${noteId}/properties?definitionId=${property.definitionId}`,
        { method: 'PUT', body: { value } },
      );
      onUpdated(updated);
    } catch (error) {
      toast.error(errorMessage(error, locale));
      setLocal(currentText());
    } finally {
      setSaving(false);
    }
  };

  const commitText = () => {
    const original = currentText();
    if (property.type === 'number') {
      const trimmed = local.trim();
      if (trimmed === original) return;
      if (!trimmed) {
        void commit(null);
        return;
      }
      const parsed = Number(trimmed.replace(/,/g, ''));
      if (!Number.isFinite(parsed)) {
        toast.error(t('err.PROPERTY_VALUE_INVALID'));
        setLocal(original);
        return;
      }
      void commit(parsed);
      return;
    }
    const next = property.type === 'url' ? local.trim() : local;
    if (next !== original) void commit(next === '' ? null : next);
  };

  const disabled = saving;

  if (property.type === 'checkbox') {
    const checked = property.value === true;
    return (
      <label className="flex cursor-pointer items-center gap-2.5 py-0.5 text-sm">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => void commit(event.target.checked)}
          className="h-4 w-4 rounded border-line accent-[#0f766e]"
        />
        <span className="text-xs text-muted">{checked ? '✓' : '—'}</span>
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" aria-hidden /> : null}
      </label>
    );
  }

  if (property.type === 'select') {
    const value = typeof property.value === 'string' ? property.value : '';
    return (
      <select
        className={cn(selectClass, 'h-8.5 text-xs')}
        value={value}
        disabled={disabled}
        onChange={(event) => void commit(event.target.value || null)}
        aria-label={property.name}
      >
        <option value="">{t('selectPlaceholder')}</option>
        {property.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }

  if (property.type === 'multiselect') {
    const selected = Array.isArray(property.value) ? (property.value as string[]) : [];
    return (
      <div>
        <div className="flex flex-wrap gap-1.5">
          {property.options.map((option) => {
            const active = selected.includes(option);
            return (
              <button
                key={option}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => {
                  const next = active ? selected.filter((item) => item !== option) : [...selected, option];
                  void commit(next);
                }}
                className={cn(
                  'rounded-lg border px-2 py-1 text-[12.5px] font-medium transition disabled:opacity-60',
                  active
                    ? 'border-primary bg-primary text-white shadow-sm'
                    : 'border-line bg-surface text-ink hover:border-primary/40 hover:bg-primary-soft/40',
                )}
              >
                {option}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-[12px] text-muted">{t('multiselectHint')}</p>
      </div>
    );
  }

  if (property.type === 'date') {
    const value = typeof local === 'string' ? local : '';
    return (
      <div>
        <input
          type="date"
          dir="ltr"
          className={cn(inputClass, 'h-8.5 text-left text-xs')}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            setLocal(next);
            void commit(next || null);
          }}
          aria-label={property.name}
        />
        {typeof property.value === 'string' && property.value ? (
          <p className="mt-1 text-[12px] text-muted">
            {t('typeDate')}: {formatStoredDate(property.value, locale, calendar)}
          </p>
        ) : null}
      </div>
    );
  }

  // text | number | url
  return (
    <div className="relative">
      <input
        className={cn(inputClass, 'h-8.5 pe-8 text-xs', (property.type === 'number' || property.type === 'url') && 'text-left')}
        dir={property.type === 'number' || property.type === 'url' ? 'ltr' : 'auto'}
        type="text"
        inputMode={property.type === 'number' ? 'decimal' : property.type === 'url' ? 'url' : 'text'}
        value={local}
        disabled={disabled}
        placeholder={property.type === 'url' ? 'https://…' : t('infoNoValue')}
        onChange={(event) => setLocal(event.target.value)}
        onBlur={commitText}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        aria-label={property.name}
      />
      {saving ? (
        <Loader2 className="absolute end-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted" aria-hidden />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                            Add property dialog                             */
/* -------------------------------------------------------------------------- */

interface AddPropertyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  noteId: string;
  assigned: NotePropertyDTO[];
  onAdded: (property: NotePropertyDTO) => void;
}

function AddPropertyDialog({ open, onOpenChange, noteId, assigned, onAdded }: AddPropertyDialogProps) {
  const { t, locale } = useI18n();
  const definitions = useWorkspaceStore((state) => state.snapshot?.propertyDefinitions) ?? [];
  const refresh = useWorkspaceStore((state) => state.refresh);
  const [name, setName] = useState('');
  const [type, setType] = useState<PropertyTypeDTO>('text');
  const [optionsText, setOptionsText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName('');
      setType('text');
      setOptionsText('');
      setError(null);
      setBusyId(null);
      setCreating(false);
    }
  }, [open]);

  const assignedIds = new Set(assigned.map((property) => property.definitionId));
  const available = definitions.filter((definition) => !assignedIds.has(definition.id));
  const needsOptions = type === 'select' || type === 'multiselect';

  const addExisting = async (definition: PropertyDefinitionDTO) => {
    setBusyId(definition.id);
    setError(null);
    try {
      const { property } = await apiFetch<{ property: NotePropertyDTO }>(`/api/negar/notes/${noteId}/properties`, {
        method: 'POST',
        body: { definitionId: definition.id },
      });
      onAdded(property);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, locale));
    } finally {
      setBusyId(null);
    }
  };

  const createAndAdd = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('nameRequired'));
      return;
    }
    const options = optionsText
      .split(/[،,]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (needsOptions && options.length === 0) {
      setError(t('infoPropertyOptionsHint'));
      return;
    }
    setCreating(true);
    setError(null);
    let createdDefinition: PropertyDefinitionDTO | null = null;
    try {
      const { definition } = await apiFetch<{ definition: PropertyDefinitionDTO }>('/api/negar/properties', {
        method: 'POST',
        body: { name: trimmed, type, ...(needsOptions ? { options } : {}) },
      });
      createdDefinition = definition;
      const { property } = await apiFetch<{ property: NotePropertyDTO }>(`/api/negar/notes/${noteId}/properties`, {
        method: 'POST',
        body: { definitionId: definition.id },
      });
      onAdded(property);
      await refresh();
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, locale));
      if (createdDefinition) await refresh().catch(() => undefined);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!creating && !busyId) onOpenChange(next);
      }}
      title={t('infoAddProperty')}
      size="md"
      headerIcon={<SlidersHorizontal className="h-4.5 w-4.5" aria-hidden />}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={creating || Boolean(busyId)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onClick={() => void createAndAdd()} loading={creating} disabled={Boolean(busyId)}>
            <Plus className="h-4 w-4" aria-hidden />
            {t('add')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {available.length > 0 ? (
          <div>
            <h3 className="mb-2 text-xs font-semibold text-muted">{t('infoExistingProperty')}</h3>
            <div className="space-y-1.5">
              {available.map((definition) => (
                <div
                  key={definition.id}
                  className="flex items-center gap-2 rounded-xl border border-line bg-surface-2/40 px-3 py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{definition.name}</span>
                    <span className="block text-[12px] text-muted">
                      {t(PROPERTY_TYPE_KEYS[definition.type])}
                      {definition.options.length > 0 ? ` · ${definition.options.join('، ')}` : ''}
                    </span>
                  </span>
                  <Button
                    variant="soft"
                    size="sm"
                    loading={busyId === definition.id}
                    disabled={creating}
                    onClick={() => void addExisting(definition)}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    {t('add')}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line bg-surface-2/40 px-3 py-4 text-center text-xs leading-6 text-muted">
            {t('infoNoPropertyDefinitions')}
          </p>
        )}

        <div className="border-t border-line pt-4">
          <h3 className="mb-3 text-xs font-semibold text-muted">{t('infoNewPropertyTitle')}</h3>
          <div className="space-y-3">
            <div>
              <label className={labelClass} htmlFor="new-property-name">
                {t('infoPropertyName')}
              </label>
              <input
                id="new-property-name"
                className={inputClass}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                placeholder={t('infoPropertyNamePlaceholder')}
                maxLength={80}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="new-property-type">
                {t('infoPropertyType')}
              </label>
              <select
                id="new-property-type"
                className={selectClass}
                value={type}
                onChange={(event) => {
                  setType(event.target.value as PropertyTypeDTO);
                  setError(null);
                }}
              >
                {(Object.keys(PROPERTY_TYPE_KEYS) as PropertyTypeDTO[]).map((value) => (
                  <option key={value} value={value}>
                    {t(PROPERTY_TYPE_KEYS[value])}
                  </option>
                ))}
              </select>
            </div>
            {needsOptions ? (
              <div>
                <label className={labelClass} htmlFor="new-property-options">
                  {t('infoPropertyOptions')}
                </label>
                <input
                  id="new-property-options"
                  className={inputClass}
                  value={optionsText}
                  onChange={(event) => {
                    setOptionsText(event.target.value);
                    setError(null);
                  }}
                  placeholder="کم، متوسط، زیاد"
                />
                <p className="mt-1 text-[12px] leading-5 text-muted">{t('infoPropertyOptionsHint')}</p>
              </div>
            ) : null}
          </div>
        </div>

        {error ? (
          <p className="banner-danger rounded-xl px-3 py-2 text-xs leading-6">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*                         Property manager dialog                            */
/* -------------------------------------------------------------------------- */

interface PropertyManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function PropertyManagerDialog({ open, onOpenChange }: PropertyManagerDialogProps) {
  const { t, locale } = useI18n();
  const definitions = useWorkspaceStore((state) => state.snapshot?.propertyDefinitions) ?? [];
  const refresh = useWorkspaceStore((state) => state.refresh);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [optionsText, setOptionsText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PropertyDefinitionDTO | null>(null);

  useEffect(() => {
    if (open) {
      setEditingId(null);
      setError(null);
      setDeleteTarget(null);
    }
  }, [open]);

  const startEdit = (definition: PropertyDefinitionDTO) => {
    setEditingId(definition.id);
    setName(definition.name);
    setOptionsText(definition.options.join('، '));
    setError(null);
  };

  const saveEdit = async (definition: PropertyDefinitionDTO) => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('nameRequired'));
      return;
    }
    const needsOptions = definition.type === 'select' || definition.type === 'multiselect';
    const options = optionsText
      .split(/[،,]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (needsOptions && options.length === 0) {
      setError(t('infoPropertyOptionsHint'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { definition: updated } = await apiFetch<{ definition: PropertyDefinitionDTO }>(
        `/api/negar/properties/${definition.id}`,
        {
          method: 'PATCH',
          body: { name: trimmed, ...(needsOptions ? { options } : {}) },
        },
      );
      useNoteCacheStore.setState((state) => {
        const details = { ...state.details };
        for (const [id, detail] of Object.entries(details)) {
          if (detail.properties.some((property) => property.definitionId === updated.id)) {
            details[id] = {
              ...detail,
              properties: detail.properties.map((property) =>
                property.definitionId === updated.id
                  ? { ...property, name: updated.name, options: updated.options }
                  : property,
              ),
            };
          }
        }
        return { details };
      });
      await refresh();
      setEditingId(null);
      toast.success(t('infoPropertySavedToast'));
    } catch (err) {
      setError(errorMessage(err, locale));
    } finally {
      setSaving(false);
    }
  };

  const deleteDefinition = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    await apiFetch(`/api/negar/properties/${targetId}`, { method: 'DELETE' });
    useNoteCacheStore.setState((state) => {
      const details = { ...state.details };
      for (const [id, detail] of Object.entries(details)) {
        if (detail.properties.some((property) => property.definitionId === targetId)) {
          details[id] = {
            ...detail,
            properties: detail.properties.filter((property) => property.definitionId !== targetId),
          };
        }
      }
      return { details };
    });
    setDeleteTarget(null);
    await refresh();
  };

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title={t('infoManageProperties')}
        description={t('infoPropertyTypeLocked')}
        size="md"
        headerIcon={<Settings2 className="h-4.5 w-4.5" aria-hidden />}
      >
        {definitions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line bg-surface-2/50 px-4 py-8 text-center text-[13px] text-muted">
            {t('infoNoPropertyDefinitions')}
          </p>
        ) : (
          <div className="space-y-2">
            {definitions.map((definition) => {
              const editing = editingId === definition.id;
              const needsOptions = definition.type === 'select' || definition.type === 'multiselect';
              return (
                <div key={definition.id} className="rounded-xl border border-line bg-surface px-3 py-2.5">
                  {editing ? (
                    <div className="space-y-2.5">
                      <div>
                        <label className={labelClass} htmlFor={`edit-prop-name-${definition.id}`}>
                          {t('infoPropertyName')}
                        </label>
                        <input
                          id={`edit-prop-name-${definition.id}`}
                          className={cn(inputClass, 'h-8.5 text-xs')}
                          value={name}
                          onChange={(event) => {
                            setName(event.target.value);
                            setError(null);
                          }}
                          maxLength={80}
                        />
                      </div>
                      {needsOptions ? (
                        <div>
                          <label className={labelClass} htmlFor={`edit-prop-options-${definition.id}`}>
                            {t('infoPropertyOptions')}
                          </label>
                          <input
                            id={`edit-prop-options-${definition.id}`}
                            className={cn(inputClass, 'h-8.5 text-xs')}
                            value={optionsText}
                            onChange={(event) => {
                              setOptionsText(event.target.value);
                              setError(null);
                            }}
                          />
                          <p className="mt-1 text-[12px] leading-5 text-muted">{t('infoPropertyOptionsHint')}</p>
                        </div>
                      ) : null}
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => void saveEdit(definition)}
                          loading={saving}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden />
                          {t('save')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setEditingId(null)} disabled={saving}>
                          {t('cancel')}
                        </Button>
                      </div>
                      {error ? <p className="text-xs leading-6 text-danger">{error}</p> : null}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{definition.name}</span>
                        <span className="block truncate text-[12px] text-muted">
                          {t(PROPERTY_TYPE_KEYS[definition.type])}
                          {definition.options.length > 0 ? ` · ${definition.options.join('، ')}` : ''}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => startEdit(definition)}
                        aria-label={`${t('edit')}: ${definition.name}`}
                        title={t('edit')}
                        className="flex h-7.5 w-7.5 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(definition)}
                        aria-label={`${t('delete')}: ${definition.name}`}
                        title={t('delete')}
                        className="flex h-7.5 w-7.5 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title={t('infoPropertyDeleteTitle')}
        description={
          deleteTarget ? t('infoPropertyDeleteBody', { name: deleteTarget.name }) : ''
        }
        confirmLabel={t('delete')}
        onConfirm={deleteDefinition}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*                              Versions dialog                               */
/* -------------------------------------------------------------------------- */

interface VersionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  noteId: string;
}

function VersionsDialog({ open, onOpenChange, noteId }: VersionsDialogProps) {
  const { t, locale, calendar } = useI18n();
  const refresh = useWorkspaceStore((state) => state.refresh);
  const [versions, setVersions] = useState<NoteVersionDTO[]>([]);
  const [current, setCurrent] = useState<NoteDetailDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<NoteVersionDTO | null>(null);
  const [selectedMeta, setSelectedMeta] = useState<NoteVersionDTO | null>(null);
  const [selected, setSelected] = useState<NoteVersionDetailDTO | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [mode, setMode] = useState<'preview' | 'compare'>('preview');
  const detailReqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRestoreTarget(null);
    setSelected(null);
    setSelectedMeta(null);
    setDetailError(null);
    setMode('preview');
    Promise.all([
      apiFetch<{ versions: NoteVersionDTO[] }>(`/api/negar/notes/${noteId}/versions`),
      apiFetch<{ note: NoteDetailDTO }>(`/api/negar/notes/${noteId}`).catch(() => null),
    ])
      .then(([versionResult, noteResult]) => {
        if (cancelled) return;
        setVersions(versionResult.versions);
        setCurrent(noteResult?.note ?? null);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err, locale));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, noteId, locale]);

  const loadVersion = async (version: NoteVersionDTO, nextMode: 'preview' | 'compare') => {
    setSelectedMeta(version);
    setMode(nextMode);
    setDetailError(null);
    setDetailLoading(true);
    const requestId = detailReqRef.current + 1;
    detailReqRef.current = requestId;
    try {
      const detail = await apiFetch<NoteVersionDetailDTO>(`/api/negar/notes/${noteId}/versions/${version.id}`);
      if (detailReqRef.current !== requestId) return;
      setSelected(detail);
    } catch (err) {
      if (detailReqRef.current !== requestId) return;
      setSelected(null);
      setDetailError(errorMessage(err, locale));
    } finally {
      if (detailReqRef.current === requestId) setDetailLoading(false);
    }
  };

  const [restoring, setRestoring] = useState(false);
  const restore = async () => {
    if (!restoreTarget || restoring) return;
    setRestoring(true);
    try {
      const { note } = await apiFetch<{ note: NoteDetailDTO }>(
        `/api/negar/notes/${noteId}/versions/${restoreTarget.id}`,
        { method: 'POST' },
      );
      useNoteCacheStore.getState().setDetail(note);
      useNoteCacheStore.getState().requestReload(noteId);
      useWorkspaceStore.getState().updateNoteSummary(noteId, {
        title: note.title,
        version: note.version,
        updatedAt: note.updatedAt,
      });
      setRestoreTarget(null);
      onOpenChange(false);
      await refresh();
      toast.success(t('infoVersionToast'));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setRestoring(false);
    }
  };

  const diffLines = useMemo(() => {
    if (!selected || mode !== 'compare') return [];
    const oldLines = (selected.contentMarkdown || selected.contentHtml || '').split(/\r?\n/);
    const newLines = (current?.contentMarkdown || current?.contentHtml || '').split(/\r?\n/);
    if (oldLines.length === 1 && oldLines[0] === '' && newLines.length === 1 && newLines[0] === '') return [];
    return computeLineDiff(oldLines, newLines);
  }, [current, mode, selected]);
  const addedCount = diffLines.filter((line) => line.kind === 'added').length;
  const removedCount = diffLines.filter((line) => line.kind === 'removed').length;
  const hasChanges = addedCount + removedCount > 0;

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title={t('infoVersionsTitle')}
        description={t('infoVersions')}
        size="lg"
        headerIcon={<History className="h-4.5 w-4.5" aria-hidden />}
      >
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {t('loading')}
          </div>
        ) : null}
        {error ? <p className="rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger">{error}</p> : null}
        {!loading && !error && versions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line bg-surface-2/50 px-4 py-8 text-center text-[13px] text-muted">
            {t('infoVersionsEmpty')}
          </p>
        ) : null}

        {!loading && versions.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-[minmax(0,270px)_minmax(0,1fr)]">
            <div className="scrollbar-thin max-h-[60vh] space-y-1.5 overflow-y-auto pe-1">
              {versions.map((version) => {
                const isSelected = selectedMeta?.id === version.id;
                const isCurrent = current ? current.version === version.version : false;
                return (
                  <div
                    key={version.id}
                    className={`rounded-xl border px-2.5 py-2 transition ${
                      isSelected ? 'border-primary/50 bg-primary-soft/40' : 'border-line bg-surface'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void loadVersion(version, mode)}
                      className="flex w-full items-start gap-2 text-start"
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                        <Clock3 className="h-3.5 w-3.5" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-ink">
                            {t('infoVersionNumber', { version: version.version })}
                          </span>
                          {isCurrent ? (
                            <span className="chip-success">
                              {t('versionsCurrent')}
                            </span>
                          ) : null}
                          <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
                            {t(CHANGE_TYPE_KEYS[version.changeType])}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[12.5px] text-muted">{version.title}</span>
                        <span className="mt-0.5 block text-[12px] text-muted/80">
                          {formatDateTime(version.createdAt, locale, calendar)}
                        </span>
                      </span>
                    </button>
                    <div className="mt-1.5 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void loadVersion(version, 'preview')}
                        className="flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[12px] font-medium text-muted transition hover:bg-surface hover:text-ink"
                      >
                        <Eye className="h-3 w-3" aria-hidden />
                        {t('versionsPreview')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadVersion(version, 'compare')}
                        className="flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[12px] font-medium text-muted transition hover:bg-surface hover:text-ink"
                      >
                        <GitCompare className="h-3 w-3" aria-hidden />
                        {t('versionsCompare')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestoreTarget(version)}
                        aria-label={t('infoVersionRestore')}
                        title={t('infoVersionRestore')}
                        className="flex h-6 w-6 items-center justify-center rounded-lg text-muted transition hover:bg-primary-soft hover:text-primary"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex min-h-[240px] min-w-0 flex-col rounded-xl border border-line bg-surface-2/30">
              {selectedMeta ? (
                <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                    {mode === 'preview'
                      ? t('infoVersionPreviewTitle', { version: selectedMeta.version })
                      : t('versionsCompareHint', {
                          version: selectedMeta.version,
                          current: current ? current.version : '—',
                        })}
                  </span>
                  <div className="segmented" role="group">
                    <button type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>
                      <Eye className="h-3 w-3" aria-hidden />
                      {t('versionsPreview')}
                    </button>
                    <button type="button" aria-pressed={mode === 'compare'} onClick={() => setMode('compare')}>
                      <GitCompare className="h-3 w-3" aria-hidden />
                      {t('versionsCompare')}
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-3">
                {!selectedMeta ? (
                  <p className="py-8 text-center text-xs leading-6 text-muted">{t('versionsStored')}</p>
                ) : detailLoading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    {t('versionsLoading')}
                  </div>
                ) : detailError ? (
                  <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{detailError}</p>
                ) : selected && mode === 'preview' ? (
                  <div className="note-editor">
                    <div
                      className="ProseMirror !min-h-0 !pb-2 !text-[13px]"
                      dir="auto"
                      dangerouslySetInnerHTML={{ __html: selected.contentHtml }}
                    />
                  </div>
                ) : selected && mode === 'compare' ? (
                  hasChanges ? (
                    <div>
                      <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="chip-success">
                          {t('versionsAdded', { count: addedCount })}
                        </span>
                        <span className="chip-danger">
                          {t('versionsRemoved', { count: removedCount })}
                        </span>
                      </div>
                      <div className="overflow-hidden rounded-lg border border-line bg-surface font-mono text-[12.5px] leading-6">
                        {diffLines.map((line, index) => (
                          <div
                            key={index}
                            dir="auto"
                            className={
                              line.kind === 'added'
                                ? 'diff-added px-2'
                                : line.kind === 'removed'
                                  ? 'diff-removed px-2'
                                  : 'px-2 text-muted'
                            }
                          >
                            <span className="me-1 inline-block w-3 select-none font-bold opacity-70" aria-hidden>
                              {line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}
                            </span>
                            {line.text || '\u00a0'}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="py-8 text-center text-xs text-muted">{t('versionsNoChanges')}</p>
                  )
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={restoreTarget !== null}
        onOpenChange={(next) => {
          if (!next) setRestoreTarget(null);
        }}
        title={t('infoVersionRestoreTitle')}
        description={restoreTarget ? t('infoVersionRestoreBody', { version: restoreTarget.version }) : ''}
        confirmLabel={t('confirm')}
        tone="primary"
        onConfirm={restore}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Info panel                                 */
/* -------------------------------------------------------------------------- */

function Section({
  title,
  icon,
  action,
  children,
}: {
  title: string;
  icon: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border-b border-line px-4 py-4 last:border-b-0">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary-soft text-primary [&_svg]:h-3.5 [&_svg]:w-3.5">{icon}</span>
        <h3 className="ds-label min-w-0 flex-1">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

interface InfoPanelProps {
  noteId: string;
}

export function InfoPanel({ noteId }: InfoPanelProps) {
  const { t, locale, calendar } = useI18n();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const refresh = useWorkspaceStore((state) => state.refresh);
  const infoWidth = useUiStore((state) => state.infoWidth);
  const infoVisible = useUiStore((state) => state.infoVisible);
  const mobilePanel = useUiStore((state) => state.mobilePanel);
  const detail = useNoteCacheStore((state) => state.details[noteId]);
  const folders = snapshot?.folders ?? [];
  const allTags = snapshot?.tags ?? [];

  const [tagQuery, setTagQuery] = useState('');
  const [tagOpen, setTagOpen] = useState(false);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const [addPropertyOpen, setAddPropertyOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteAttachmentTarget, setDeleteAttachmentTarget] = useState<AttachmentDTO | null>(null);
  const [exporting, setExporting] = useState<'md' | 'docx' | 'pdf' | 'html' | null>(null);
  const [backlinks, setBacklinks] = useState<BacklinkDTO[]>([]);
  const [backlinksLoading, setBacklinksLoading] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [remindDraft, setRemindDraft] = useState('');
  const [metaBusy, setMetaBusy] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentDTO | null>(null);
  const [removingDefId, setRemovingDefId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reset transient UI when switching active note.
  useEffect(() => {
    setTagQuery('');
    setTagOpen(false);
    setAddPropertyOpen(false);
    setManagerOpen(false);
    setVersionsOpen(false);
    setIconPickerOpen(false);
    setDeleteAttachmentTarget(null);
  }, [noteId]);

  useEffect(() => {
    if (detail?.remindAt) {
      const date = new Date(detail.remindAt);
      if (!Number.isNaN(date.getTime())) {
        const offset = date.getTimezoneOffset();
        setRemindDraft(new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16));
      } else setRemindDraft('');
    } else setRemindDraft('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, detail?.remindAt]);

  useEffect(() => {
    if (!detail) return;
    let cancelled = false;
    setBacklinksLoading(true);
    apiFetch<{ backlinks: BacklinkDTO[] }>(`/api/negar/notes/${noteId}/backlinks`)
      .then(({ backlinks: rows }) => {
        if (!cancelled) setBacklinks(rows);
      })
      .catch(() => {
        if (!cancelled) setBacklinks([]);
      })
      .finally(() => {
        if (!cancelled) setBacklinksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [noteId, detail?.updatedAt]);

  const patchMeta = async (patch: { icon?: string | null; remindAt?: string | null }) => {
    if (metaBusy) return;
    setMetaBusy(true);
    try {
      const result = await apiFetch<{
        icon: string | null;
        coverUrl: string | null;
        remindAt: string | null;
      }>(`/api/negar/notes/${noteId}/meta`, { method: 'PATCH', body: patch });
      patchDetail({ icon: result.icon, remindAt: result.remindAt });
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setMetaBusy(false);
    }
  };

  const chooseIcon = async (icon: string | null) => {
    await patchMeta({ icon });
    setIconPickerOpen(false);
  };

  const patchDetail = (patch: Partial<NoteDetailDTO>) => {
    useNoteCacheStore.getState().patchDetail(noteId, patch);
  };

  const assignedTagIds = useMemo(() => new Set(detail?.tags.map((tag) => tag.id) ?? []), [detail?.tags]);
  const suggestions = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    return allTags
      .filter((tag) => !assignedTagIds.has(tag.id) && (!q || tag.name.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [allTags, assignedTagIds, tagQuery]);
  const canCreateTag = useMemo(() => {
    const q = tagQuery.trim();
    if (!q) return false;
    return !allTags.some((tag) => tag.name.toLowerCase() === q.toLowerCase());
  }, [allTags, tagQuery]);

  const saveTags = async (tagIds: string[]) => {
    if (tagBusy || !detail) return;
    setTagBusy(true);
    try {
      const { tags: updated } = await apiFetch<{ tags: TagDTO[] }>(`/api/negar/notes/${noteId}/tags`, {
        method: 'PUT',
        body: { tagIds },
      });
      patchDetail({ tags: updated });
      await refresh();
      setTagQuery('');
      setTagOpen(false);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setTagBusy(false);
    }
  };

  const createAndAssignTag = async () => {
    const name = tagQuery.trim();
    if (!name || !detail || tagBusy) return;
    setTagBusy(true);
    try {
      const { tag } = await apiFetch<{ tag: TagDTO }>('/api/negar/tags', { method: 'POST', body: { name } });
      await saveTags([...detail.tags.map((item) => item.id), tag.id]);
    } catch (error) {
      toast.error(errorMessage(error, locale));
      setTagBusy(false);
    }
  };

  const handleTagInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (suggestions.length > 0) void saveTags([...(detail?.tags.map((tag) => tag.id) ?? []), suggestions[0].id]);
      else if (canCreateTag) void createAndAssignTag();
    } else if (event.key === 'Escape') {
      setTagOpen(false);
    }
  };

  const handleRemoveProperty = async (definitionId: string) => {
    if (removingDefId) return;
    setRemovingDefId(definitionId);
    try {
      await apiFetch(`/api/negar/notes/${noteId}/properties?definitionId=${definitionId}`, { method: 'DELETE' });
      patchDetail({
        properties: (useNoteCacheStore.getState().details[noteId]?.properties ?? []).filter(
          (property) => property.definitionId !== definitionId,
        ),
      });
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setRemovingDefId(null);
    }
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    const added: AttachmentDTO[] = [];
    const maxBytes = Math.max(1, Number(10)) * 1024 * 1024;
    for (const file of Array.from(files)) {
      if (file.size > maxBytes) {
        toast.error(t('err.FILE_TOO_LARGE'));
        continue;
      }
      try {
        const formData = new FormData();
        formData.append('file', file);
        const { attachment } = await apiFetch<{ attachment: AttachmentDTO }>(
          `/api/negar/notes/${noteId}/attachments`,
          { method: 'POST', formData },
        );
        added.push(attachment);
      } catch (error) {
        toast.error(errorMessage(error, locale));
      }
    }
    if (added.length > 0) {
      const current = useNoteCacheStore.getState().details[noteId]?.attachments ?? detail?.attachments ?? [];
      patchDetail({ attachments: [...current, ...added] });
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const deleteAttachment = async () => {
    if (!deleteAttachmentTarget) return;
    const targetId = deleteAttachmentTarget.id;
    await apiFetch(`/api/negar/attachments/${targetId}`, { method: 'DELETE' });
    const current = useNoteCacheStore.getState().details[noteId]?.attachments ?? [];
    patchDetail({ attachments: current.filter((attachment) => attachment.id !== targetId) });
    setDeleteAttachmentTarget(null);
  };

  if (!infoVisible && mobilePanel !== 'info') {
    return (
      <aside className="hidden w-9 shrink-0 flex-col items-center border-s border-line bg-surface py-2 lg:flex">
        <Tip label={t('toggleInfo')}>
          <button
            type="button"
            onClick={() => useUiStore.getState().toggleInfo()}
            aria-label={t('toggleInfo')}
            className="icon-btn icon-btn-sm"
          >
            <PanelLeft className="h-4 w-4 rtl:block ltr:hidden" aria-hidden />
            <PanelRight className="hidden h-4 w-4 ltr:block" aria-hidden />
          </button>
        </Tip>
      </aside>
    );
  }

  if (!detail) {
    return (
      <aside
        aria-label={t('infoTitle')}
        style={{ '--info-width': `${infoWidth}px` } as CSSProperties}
        className={cn(
          'flex-col border-s border-line bg-surface',
          'fixed bottom-0 end-0 top-[52px] z-40 w-[88vw] max-w-[360px] shadow-2xl',
          'lg:static lg:z-auto lg:h-auto lg:w-[var(--info-width)] lg:max-w-none lg:shrink-0 lg:shadow-none',
          infoVisible ? 'lg:flex' : 'lg:hidden',
          mobilePanel === 'info' ? 'flex' : 'hidden',
        )}
      >
        <div className="flex flex-1 items-center justify-center text-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        </div>
      </aside>
    );
  }

  const path = folderPathNames(folders, detail.folderId);
  const properties = detail.properties;
  const handleExport = async (format: 'md' | 'docx' | 'pdf' | 'html') => {
    if (exporting) return;
    setExporting(format);
    try {
      // Flush unsaved editor changes first so the exported file matches the screen.
      const flushed = await new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(ok);
        };
        const timer = window.setTimeout(() => done(true), 4000);
        window.dispatchEvent(new CustomEvent('negar:flush-note', { detail: { noteId: detail.id, done } }));
      });
      if (!flushed) {
        toast.error(t('saveErrorToast'));
        return;
      }
      const response = await fetch(`/api/negar/notes/${detail.id}/export?format=${format}`, { cache: 'no-store' });
      if (!response.ok) {
        let message = t('exportFailed');
        try {
          const body = (await response.json()) as { error?: { code?: string; message?: string } };
          if (body?.error?.code) {
            const key = `err.${body.error.code}` as TranslationKey;
            const translated = t(key);
            message = translated !== key ? translated : body.error.message || message;
          }
        } catch {
          // keep generic message
        }
        toast.error(message);
        return;
      }
      const warningsHeader = response.headers.get('X-Export-Warnings');
      const fallbackName = format === 'md' ? 'note.md' : format === 'docx' ? 'note.docx' : format === 'html' ? 'note.html' : 'note.pdf';
      const fileName = exportFileName(response.headers.get('Content-Disposition'), fallbackName);
      const blob = await response.blob();
      saveBlob(blob, fileName);
      if (warningsHeader) {
        try {
          const warnings = JSON.parse(decodeURIComponent(warningsHeader)) as string[];
          if (Array.isArray(warnings) && warnings.length > 0) toast.info(warnings.join(' · '));
        } catch {
          // warnings are optional
        }
      }
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setExporting(null);
    }
  };

  const attachments = detail.attachments;

  return (
    <>
      <aside
        aria-label={t('infoTitle')}
        style={{ '--info-width': `${infoWidth}px` } as CSSProperties}
        className={cn(
          'flex-col border-s border-line bg-surface',
          'fixed bottom-0 end-0 top-[52px] z-40 w-[88vw] max-w-[360px] shadow-2xl',
          'lg:static lg:z-auto lg:h-auto lg:w-[var(--info-width)] lg:max-w-none lg:shrink-0 lg:shadow-none',
          infoVisible ? 'lg:flex' : 'lg:hidden',
          mobilePanel === 'info' ? 'flex' : 'hidden',
        )}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5">
          <h2 className="min-w-0 flex-1 truncate text-xs font-bold uppercase tracking-wide text-muted">
            {t('infoTitle')}
          </h2>
          <Tip label={t('toggleInfo')}>
            <button
              type="button"
              onClick={() => {
                const ui = useUiStore.getState();
                if (window.matchMedia('(min-width: 1024px)').matches) ui.toggleInfo();
                else ui.setMobilePanel('none');
              }}
              aria-label={t('toggleInfo')}
              className="icon-btn icon-btn-sm hidden lg:inline-flex"
            >
              <PanelLeft className="h-4 w-4 rtl:block ltr:hidden" aria-hidden />
              <PanelRight className="hidden h-4 w-4 ltr:block" aria-hidden />
            </button>
          </Tip>
          <button
            type="button"
            onClick={() => useUiStore.getState().setMobilePanel('none')}
            aria-label={t('close')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
          {/* Meta */}
          <section className="space-y-2 border-b border-line px-4 py-4 text-xs">
            <div className="flex items-start gap-2">
              <CalendarPlus className="mt-1 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-muted">{t('infoCreated')}</p>
                <p className="mt-0.5 leading-5 text-ink/90" dir="auto">
                  {formatDateTime(detail.createdAt, locale, calendar)}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <CalendarClock className="mt-1 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-muted">{t('infoUpdated')}</p>
                <p className="mt-0.5 leading-5 text-ink/90" dir="auto">
                  {formatDateTime(detail.updatedAt, locale, calendar)}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <FolderOpen className="mt-1 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-muted">{t('infoLocation')}</p>
                <p className="mt-0.5 truncate leading-5 text-ink/90" title={path.join(' / ')}>
                  {path.length > 0 ? path.join(' / ') : (snapshot?.workspace.name ?? '')}
                </p>
              </div>
            </div>
            {detail.dailyDate ? (
              <div className="flex items-center gap-2 rounded-lg bg-primary-soft px-2.5 py-1.5 text-[12.5px] font-medium text-primary-strong">
                <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {t('dailyNotes')} · {formatDateOnly(`${detail.dailyDate}T12:00:00.000Z`, locale, calendar)}
              </div>
            ) : null}
          </section>

          {/* Appearance and reminder */}
          <Section title={t('noteAppearance')} icon={<ImageIcon className="h-3.5 w-3.5" aria-hidden />}>
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIconPickerOpen(true)}
                  className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-line bg-surface px-2.5 text-start transition hover:border-primary/40 hover:bg-surface-2"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                    {detail.icon ? <NoteIcon icon={detail.icon} size="md" /> : <Smile className="h-4 w-4" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{t('noteIconPick')}</span>
                </button>
                {detail.icon ? (
                  <button
                    type="button"
                    disabled={metaBusy}
                    onClick={() => void chooseIcon(null)}
                    aria-label={t('noteIconRemove')}
                    title={t('noteIconRemove')}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>
              <Modal
                open={iconPickerOpen}
                onOpenChange={setIconPickerOpen}
                title={t('noteIconPickerTitle')}
                description={t('noteIconPickerDesc')}
                size="lg"
                headerIcon={<Smile className="h-4 w-4" aria-hidden />}
              >
                <div className="space-y-5">
                  {NOTE_ICON_GROUPS.map((group) => (
                    <section key={group.id}>
                      <p className="mb-2 text-[12px] font-semibold text-muted">{t(group.labelKey)}</p>
                      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
                        {group.icons.map((item) => {
                          const value = noteIconValue(item.name);
                          const selected = detail.icon === value;
                          const Icon = item.icon;
                          return (
                            <button
                              key={item.name}
                              type="button"
                              onClick={() => void chooseIcon(value)}
                              aria-label={item.name}
                              aria-pressed={selected}
                              title={item.name}
                              className={cn(
                                'flex h-10 items-center justify-center rounded-xl border transition',
                                group.softClass,
                                selected ? 'border-primary ring-2 ring-primary/30' : 'border-transparent hover:border-line',
                              )}
                            >
                              <Icon className={cn('h-5 w-5', group.colorClass)} aria-hidden />
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </Modal>
              <div className="ds-card-soft rounded-xl p-2.5">
                <p className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                  <Bell className="h-3.5 w-3.5 text-primary" aria-hidden />
                  {t('noteReminder')}
                </p>
                <div className="flex min-w-0 items-center gap-1.5">
                  <input
                    type="datetime-local"
                    value={remindDraft}
                    onChange={(event) => setRemindDraft(event.target.value)}
                    aria-label={t('noteReminder')}
                    className={cn(inputClass, 'h-8.5 min-w-0 flex-1 px-2 text-[12px]')}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0 text-[12px]"
                    disabled={metaBusy || !remindDraft}
                    onClick={() => {
                      const date = new Date(remindDraft);
                      if (Number.isNaN(date.getTime())) return;
                      void patchMeta({ remindAt: date.toISOString() }).then(() => toast.success(t('noteReminderSaved')));
                    }}
                  >
                    {t('noteReminderSet')}
                  </Button>
                </div>
                {detail.remindAt ? (
                  <button
                    type="button"
                    disabled={metaBusy}
                    onClick={() => void patchMeta({ remindAt: null })}
                    className="mt-1.5 text-[12px] font-medium text-danger hover:underline disabled:opacity-50"
                  >
                    {t('noteReminderClear')}
                  </button>
                ) : null}
              </div>
            </div>
          </Section>

          {/* Tags */}
          <Section
            title={t('infoTags')}
            icon={<TagIcon className="h-3.5 w-3.5" aria-hidden />}
            action={
              <Tip label={t('infoManageTags')}>
                <button
                  type="button"
                  onClick={() => setTagManagerOpen(true)}
                  aria-label={t('infoManageTags')}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
                >
                  <Settings2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              </Tip>
            }
          >
            {detail.tags.length === 0 ? (
              <p className="text-[12.5px] leading-5 text-muted">{t('infoNoTags')}</p>
            ) : (
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {detail.tags.map((tag) => (
                  <span
                    key={tag.id}
                    className="inline-flex max-w-full items-center gap-1 rounded-lg border border-line bg-surface-2/70 py-1 pe-1 ps-2 text-[12.5px] font-medium text-ink"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden />
                    <span className="min-w-0 truncate">{tag.name}</span>
                    <button
                      type="button"
                      disabled={tagBusy}
                      onClick={() =>
                        void saveTags(
                          (detail.tags ?? []).filter((item) => item.id !== tag.id).map((item) => item.id),
                        )
                      }
                      aria-label={`${t('remove')}: ${tag.name}`}
                      title={t('remove')}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                    >
                      <X className="h-3 w-3" aria-hidden />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="relative">
              <input
                className={cn(inputClass, 'h-8.5 pe-8 text-xs')}
                value={tagQuery}
                disabled={tagBusy}
                onChange={(event) => {
                  setTagQuery(event.target.value);
                  setTagOpen(true);
                }}
                onFocus={() => setTagOpen(true)}
                onBlur={() => window.setTimeout(() => setTagOpen(false), 120)}
                onKeyDown={handleTagInputKeyDown}
                placeholder={t('infoTagPlaceholder')}
                aria-label={t('infoAddTag')}
                maxLength={40}
              />
              {tagBusy ? (
                <Loader2 className="absolute end-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted" aria-hidden />
              ) : (
                <Plus className="pointer-events-none absolute end-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
              )}
              {tagOpen && (suggestions.length > 0 || canCreateTag) ? (
                <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-52 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg">
                  {suggestions.map((tag) => (
                    <button
                      key={tag.id}
                      type="button"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        void saveTags([...detail.tags.map((item) => item.id), tag.id]);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-ink transition hover:bg-surface-2"
                    >
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                    </button>
                  ))}
                  {canCreateTag ? (
                    <button
                      type="button"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        void createAndAssignTag();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs font-medium text-primary-strong transition hover:bg-primary-soft"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{t('infoCreateTagOption', { name: tagQuery.trim() })}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Section>

          {/* Properties */}
          <Section
            title={t('infoProperties')}
            icon={<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />}
            action={
              <div className="flex items-center gap-0.5">
                <Tip label={t('infoManageProperties')}>
                  <button
                    type="button"
                    onClick={() => setManagerOpen(true)}
                    aria-label={t('infoManageProperties')}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
                  >
                    <Settings2 className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </Tip>
                <Tip label={t('infoAddProperty')}>
                  <button
                    type="button"
                    onClick={() => setAddPropertyOpen(true)}
                    aria-label={t('infoAddProperty')}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-primary transition hover:bg-primary-soft"
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                  </button>
                </Tip>
              </div>
            }
          >
            {properties.length === 0 ? (
              <p className="text-[12.5px] leading-5 text-muted">{t('infoNoProperties')}</p>
            ) : (
              <div className="space-y-2">
                {properties.map((property) => (
                  <div key={property.id} className="rounded-xl border border-line bg-surface-2/40 p-2.5">
                    <div className="mb-1.5 flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{property.name}</span>
                      <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 text-[11px] text-muted">
                        {t(PROPERTY_TYPE_KEYS[property.type])}
                      </span>
                      <Tip label={t('infoRemoveFromNote')}>
                        <button
                          type="button"
                          disabled={removingDefId === property.definitionId}
                          onClick={() => void handleRemoveProperty(property.definitionId)}
                          aria-label={`${t('infoRemoveFromNote')}: ${property.name}`}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-danger-soft hover:text-danger disabled:opacity-40"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </Tip>
                    </div>
                    <PropertyValueEditor
                      noteId={noteId}
                      property={property}
                      onUpdated={(updated) => {
                        const current = useNoteCacheStore.getState().details[noteId]?.properties ?? [];
                        patchDetail({
                          properties: current.map((item) => (item.id === updated.id ? updated : item)),
                        });
                      }}
                    />
                  </div>
                ))}
              </div>
            )}
          </Section>

          {/* Attachments */}
          <Section
            title={t('infoAttachments')}
            icon={<Paperclip className="h-3.5 w-3.5" aria-hidden />}
            action={
              <Tip label={t('infoUpload')}>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  aria-label={t('infoUpload')}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-primary transition hover:bg-primary-soft disabled:opacity-50"
                >
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Upload className="h-3.5 w-3.5" aria-hidden />}
                </button>
              </Tip>
            }
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="sr-only"
              id="info-attachment-input"
              onChange={(event) => void uploadFiles(event.target.files)}
            />
            {attachments.length === 0 ? (
              <p className="text-[12.5px] leading-5 text-muted">{t('infoNoAttachments')}</p>
            ) : (
              <div className="space-y-1.5">
                {attachments.map((attachment) => (
                  <div
                    key={attachment.id}
                    className="flex items-center gap-2 rounded-xl border border-line bg-surface-2/40 px-2.5 py-2"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface text-primary">
                      {attachment.kind === 'image' ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={attachment.url}
                          alt={attachment.fileName}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full cursor-pointer object-cover"
                          onClick={() => setPreviewAttachment(attachment)}
                        />
                      ) : (
                        <FileText className="h-4 w-4" aria-hidden />
                      )}
                    </span>
                    <a
                      href={attachment.url}
                      download={attachment.fileName}
                      target="_blank"
                      rel="noreferrer"
                      className="min-w-0 flex-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
                      title={attachment.fileName}
                    >
                      <span className="block truncate text-xs font-medium text-ink hover:text-primary">{attachment.fileName}</span>
                      <span className="block text-[12px] text-muted">{formatBytes(attachment.sizeBytes)}</span>
                    </a>
                    <span className="flex shrink-0 items-center gap-0.5">
                      {attachment.kind === 'image' || attachment.mimeType === 'application/pdf' ? (
                        <button
                          type="button"
                          onClick={() => setPreviewAttachment(attachment)}
                          aria-label={`${t('infoPreview')}: ${attachment.fileName}`}
                          title={t('infoPreview')}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-surface hover:text-ink"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      ) : null}
                      {attachment.kind === 'image' ? (
                        <button
                          type="button"
                          onClick={() => {
                            window.dispatchEvent(
                              new CustomEvent('negar:insert-image', {
                                detail: { url: attachment.url, alt: attachment.fileName, noteId: detail.id },
                              }),
                            );
                            toast.success(t('infoInsertInNote'));
                          }}
                          aria-label={`${t('infoInsertInNote')}: ${attachment.fileName}`}
                          title={t('infoInsertInNote')}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-primary-soft hover:text-primary"
                        >
                          <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      ) : null}
                      <a
                        href={`${attachment.url}?download=1`}
                        download={attachment.fileName}
                        aria-label={`${t('infoDownload')}: ${attachment.fileName}`}
                        title={t('infoDownload')}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-surface hover:text-ink"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden />
                      </a>
                      <button
                        type="button"
                        onClick={() => setDeleteAttachmentTarget(attachment)}
                        aria-label={`${t('delete')}: ${attachment.fileName}`}
                        title={t('delete')}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}
            <Button
              variant="secondary"
              size="sm"
              className="mt-2.5 w-full"
              onClick={() => fileInputRef.current?.click()}
              loading={uploading}
            >
              {uploading ? null : <Paperclip className="h-3.5 w-3.5" aria-hidden />}
              {uploading ? t('infoUploading') : t('infoUpload')}
            </Button>
          </Section>

          {/* Backlinks */}
          <Section title={t('backlinksTitle')} icon={<Link2 className="h-3.5 w-3.5" aria-hidden />}>
            {backlinksLoading ? (
              <p className="text-[12.5px] text-muted">{t('backlinksLoading')}</p>
            ) : backlinks.length === 0 ? (
              <p className="text-[12.5px] leading-5 text-muted">{t('backlinksEmpty')}</p>
            ) : (
              <div className="space-y-1.5">
                {backlinks.map((item) => (
                  <button
                    key={item.noteId}
                    type="button"
                    onClick={() => {
                      useUiStore.getState().openNote(item.noteId);
                      useUiStore.getState().setMobilePanel('none');
                    }}
                    className="flex w-full items-start gap-2 rounded-xl border border-line bg-surface-2/40 px-2.5 py-2 text-start transition hover:border-primary/40 hover:bg-primary-soft/40"
                  >
                    <Bookmark className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-ink">{item.title || t('untitled')}</span>
                      <span className="mt-0.5 line-clamp-2 block text-[12px] leading-4 text-muted">{item.snippet}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted/80">{item.folderPath.join(' / ')}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Section>

          {/* Export & history */}
          <section className="space-y-2 px-4 py-4">
            <p className="px-1 text-[12px] font-semibold uppercase tracking-wide text-muted">{t('infoExport')}</p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="sm"
                className="w-full text-[12.5px]"
                onClick={() => void handleExport('docx')}
                loading={exporting === 'docx'}
                disabled={exporting !== null}
              >
                {exporting === 'docx' ? null : <FileText className="h-3.5 w-3.5 text-primary" aria-hidden />}
                {t('infoExportWord')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-full text-[12.5px]"
                onClick={() => void handleExport('pdf')}
                loading={exporting === 'pdf'}
                disabled={exporting !== null}
              >
                {exporting === 'pdf' ? null : <FileDown className="h-3.5 w-3.5 text-primary" aria-hidden />}
                {t('infoExportPdf')}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="sm"
                className="w-full text-[12.5px]"
                onClick={() => void handleExport('md')}
                loading={exporting === 'md'}
                disabled={exporting !== null}
              >
                {exporting === 'md' ? null : <Download className="h-3.5 w-3.5 text-primary" aria-hidden />}
                {t('infoExportMarkdown')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-full text-[12.5px]"
                onClick={() => void handleExport('html')}
                loading={exporting === 'html'}
                disabled={exporting !== null}
              >
                {exporting === 'html' ? null : <FileCode2 className="h-3.5 w-3.5 text-primary" aria-hidden />}
                {t('exportHtml')}
              </Button>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="w-full text-[12.5px]"
              disabled={exporting !== null}
              onClick={() => {
                let done = false;
                const go = () => {
                  if (done) return;
                  done = true;
                  window.print();
                };
                const timer = window.setTimeout(go, 900);
                window.dispatchEvent(
                  new CustomEvent('negar:flush-note', {
                    detail: {
                      noteId: detail.id,
                      done: () => {
                        window.clearTimeout(timer);
                        go();
                      },
                    },
                  }),
                );
              }}
            >
              <Printer className="h-3.5 w-3.5 text-primary" aria-hidden />
              {t('printNote')}
            </Button>
            <Button variant="secondary" size="md" className="w-full text-xs" onClick={() => setVersionsOpen(true)}>
              <History className="h-3.5 w-3.5 text-primary" aria-hidden />
              {t('infoVersions')}
            </Button>
          </section>
        </div>
      </aside>

      <TagManagerDialog open={tagManagerOpen} onOpenChange={setTagManagerOpen} />
      <AddPropertyDialog
        open={addPropertyOpen}
        onOpenChange={setAddPropertyOpen}
        noteId={noteId}
        assigned={detail.properties}
        onAdded={(property) => {
          const current = useNoteCacheStore.getState().details[noteId]?.properties ?? [];
          if (current.some((item) => item.definitionId === property.definitionId)) {
            toast.info(t('infoPropertyAlreadyAssigned'));
            return;
          }
          patchDetail({ properties: [...current, property] });
        }}
      />
      <PropertyManagerDialog open={managerOpen} onOpenChange={setManagerOpen} />
      <VersionsDialog open={versionsOpen} onOpenChange={setVersionsOpen} noteId={noteId} />
      <Modal
        open={previewAttachment !== null}
        onOpenChange={(next) => {
          if (!next) setPreviewAttachment(null);
        }}
        title={previewAttachment?.fileName ?? t('infoPreview')}
        size="lg"
        headerIcon={<Eye className="h-4.5 w-4.5" aria-hidden />}
      >
        {previewAttachment?.kind === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewAttachment.url}
            alt={previewAttachment.fileName}
            className="mx-auto max-h-[70vh] w-auto max-w-full rounded-xl object-contain"
          />
        ) : previewAttachment?.mimeType === 'application/pdf' ? (
          <iframe
            src={previewAttachment.url}
            title={previewAttachment.fileName}
            className="h-[70vh] w-full rounded-xl border border-line bg-surface"
          />
        ) : null}
      </Modal>
      <ConfirmDialog
        open={deleteAttachmentTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteAttachmentTarget(null);
        }}
        title={t('infoAttachmentDeleteTitle')}
        description={
          deleteAttachmentTarget
            ? t('infoAttachmentDeleteBody', { name: deleteAttachmentTarget.fileName })
            : ''
        }
        confirmLabel={t('delete')}
        onConfirm={deleteAttachment}
      />
    </>
  );
}

'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Filter,
  Kanban,
  Images,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, selectClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { ApiError, apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import {
  buildCalendarMonth,
  formatDateOnly,
  formatStoredDate,
  shiftCalendarView,
  todayView,
  type CalendarView,
} from '@/features/notes/lib/calendar';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type {
  BaseConfigDTO,
  BaseDTO,
  BaseFilterOperator,
  BaseRowDTO,
  BaseSort,
  BaseViewType,
  PropertyDefinitionDTO,
  TagDTO,
} from '@/features/notes/lib/types';
import type { Translate } from '@/features/notes/lib/i18n';

interface BasesWorkspaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DATE_KEYS = new Set(['createdAt', 'updatedAt', 'dailyDate']);
const FILTER_KEYS = ['title', 'folder', 'tags', 'createdAt', 'updatedAt', 'dailyDate'] as const;
const SORT_KEYS = ['title', 'folder', 'tags', 'createdAt', 'updatedAt', 'dailyDate'] as const;

const DATE_OPS: BaseFilterOperator[] = ['equals', 'notEquals', 'before', 'after', 'isEmpty', 'isNotEmpty'];
const TEXT_OPS: BaseFilterOperator[] = ['contains', 'notContains', 'equals', 'notEquals', 'isEmpty', 'isNotEmpty'];
const NUMBER_OPS: BaseFilterOperator[] = ['equals', 'notEquals', 'gt', 'lt', 'isEmpty', 'isNotEmpty'];

const OP_LABEL: Record<BaseFilterOperator, string> = {
  contains: 'baseOpContains',
  notContains: 'baseOpNotContains',
  equals: 'baseOpEquals',
  notEquals: 'baseOpNotEquals',
  gt: 'baseOpGt',
  lt: 'baseOpLt',
  isEmpty: 'baseOpIsEmpty',
  isNotEmpty: 'baseOpIsNotEmpty',
  before: 'baseOpBefore',
  after: 'baseOpAfter',
};

function findDefinition(key: string, definitions: PropertyDefinitionDTO[]): PropertyDefinitionDTO | undefined {
  if (!key.startsWith('prop:')) return undefined;
  return definitions.find((item) => item.id === key.slice(5));
}

function columnLabel(key: string, definitions: PropertyDefinitionDTO[], t: Translate): string {
  switch (key) {
    case 'title':
      return t('baseTitleColumn');
    case 'folder':
      return t('baseKeyFolder');
    case 'tags':
      return t('baseKeyTags');
    case 'createdAt':
      return t('baseKeyCreatedAt');
    case 'updatedAt':
      return t('baseKeyUpdatedAt');
    case 'dailyDate':
      return t('baseKeyDailyDate');
    default: {
      const def = findDefinition(key, definitions);
      return def?.name ?? key;
    }
  }
}

function opsForKey(key: string, definitions: PropertyDefinitionDTO[]): BaseFilterOperator[] {
  if (DATE_KEYS.has(key)) return DATE_OPS;
  const def = findDefinition(key, definitions);
  if (def?.type === 'date') return DATE_OPS;
  if (def?.type === 'number') return NUMBER_OPS;
  if (def?.type === 'checkbox') return ['equals', 'notEquals', 'isEmpty', 'isNotEmpty'];
  if (def?.type === 'select' || def?.type === 'multiselect') return TEXT_OPS;
  return TEXT_OPS;
}

function formatValueForKey(
  row: BaseRowDTO,
  key: string,
  definitions: PropertyDefinitionDTO[],
  locale: 'fa' | 'en',
  calendar: 'jalali' | 'gregorian',
  t: Translate,
): string {
  if (key.startsWith('prop:')) {
    const value = row.properties[key.slice(5)];
    if (value === null || value === undefined || value === '') return t('baseNoValues');
    const def = findDefinition(key, definitions);
    if (def?.type === 'checkbox') return value ? t('baseYes') : t('baseNo');
    if (def?.type === 'date' && typeof value === 'string') return formatStoredDate(value, locale, calendar);
    if (Array.isArray(value)) return value.length ? value.join('، ') : t('baseNoValues');
    return String(value);
  }
  switch (key) {
    case 'folder':
      return row.folderPath.join(' / ') || t('baseNoValues');
    case 'tags':
      return row.tags.length ? row.tags.map((tag) => tag.name).join('، ') : t('baseNoValues');
    case 'createdAt':
    case 'updatedAt':
      return formatDateOnly(key === 'createdAt' ? row.createdAt : row.updatedAt, locale, calendar);
    case 'dailyDate':
      return row.dailyDate ? formatStoredDate(row.dailyDate, locale, calendar) : t('baseNoValues');
    default:
      return t('baseNoValues');
  }
}

function localDateKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function rowCalendarDate(row: BaseRowDTO, key: string): string | null {
  if (key === 'dailyDate') return row.dailyDate;
  if (key === 'createdAt') return localDateKey(row.createdAt);
  if (key === 'updatedAt') return localDateKey(row.updatedAt);
  if (key.startsWith('prop:')) {
    const value = row.properties[key.slice(5)];
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
  }
  return null;
}

export function BasesWorkspace({ open, onOpenChange }: BasesWorkspaceProps) {
  const { t, locale, calendar, dir } = useI18n();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const definitions = snapshot?.propertyDefinitions ?? [];
  const tags = snapshot?.tags ?? [];
  const folders = snapshot?.folders ?? [];

  const [bases, setBases] = useState<BaseDTO[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [base, setBase] = useState<BaseDTO | null>(null);
  const [config, setConfig] = useState<BaseConfigDTO | null>(null);
  const [rows, setRows] = useState<BaseRowDTO[]>([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [deleteTarget, setDeleteTarget] = useState<BaseDTO | null>(null);
  const [showOptions, setShowOptions] = useState(true);
  const [calendarView, setCalendarView] = useState<CalendarView>(() => todayView(calendar));
  const [viewName, setViewName] = useState('');

  const configRef = useRef<BaseConfigDTO | null>(null);
  /** ID of the Base that configRef/rows currently belong to. Set synchronously on switch. */
  const baseIdRef = useRef<string | null>(null);
  const baseVersionRef = useRef<number>(1);
  const saveTimerRef = useRef<number | null>(null);
  const metaTimerRef = useRef<number | null>(null);
  const pendingConfigRef = useRef<{ id: string; config: BaseConfigDTO } | null>(null);
  const pendingMetaRef = useRef<{ id: string; patch: { name?: string; description?: string } } | null>(null);
  const loadSeqRef = useRef(0);
  const rowsSeqRef = useRef(0);
  const patchQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  /** Sends PATCH requests in order and reads the latest version at send time. */
  const patchBase = useCallback(
    (id: string, body: Record<string, unknown>): Promise<BaseDTO> => {
      const run = async (): Promise<BaseDTO> => {
        const payload = { ...body, baseVersion: baseVersionRef.current };
        let result: { base: BaseDTO };
        try {
          result = await apiFetch<{ base: BaseDTO }>(`/api/negar/bases/${id}`, { method: 'PATCH', body: payload });
        } catch (error) {
          // Retry once on transient network/server errors; conflicts are surfaced to the user.
          if (error instanceof ApiError && (error.code === 'NETWORK_ERROR' || error.status >= 500)) {
            await new Promise((resolve) => window.setTimeout(resolve, 400));
            result = await apiFetch<{ base: BaseDTO }>(`/api/negar/bases/${id}`, { method: 'PATCH', body: payload });
          } else {
            throw error;
          }
        }
        baseVersionRef.current = result.base.version;
        return result.base;
      };
      const next = patchQueueRef.current.then(run, run);
      patchQueueRef.current = next.catch(() => undefined);
      return next;
    },
    [],
  );

  const reloadRows = useCallback(async (targetId: string, nextConfig: BaseConfigDTO) => {
    const seq = rowsSeqRef.current + 1;
    rowsSeqRef.current = seq;
    if (baseIdRef.current === targetId) setRowsLoading(true);
    try {
      const result = await apiFetch<{ rows: BaseRowDTO[] }>(`/api/negar/bases/${targetId}/query`, {
        method: 'POST',
        body: { config: nextConfig },
      });
      if (rowsSeqRef.current === seq && baseIdRef.current === targetId) setRows(result.rows);
    } catch (error) {
      if (rowsSeqRef.current === seq && baseIdRef.current === targetId) {
        toast.error(errorMessage(error, locale));
      }
    } finally {
      if (rowsSeqRef.current === seq && baseIdRef.current === targetId) setRowsLoading(false);
    }
  }, [locale]);

  const flushConfig = useCallback(async () => {
    const pending = pendingConfigRef.current;
    pendingConfigRef.current = null;
    if (!pending) return;
    const { id } = pending;
    if (baseIdRef.current === id) setSaveState('saving');
    try {
      const saved = await patchBase(id, { config: pending.config });
      // Keep a newer draft config if the user edited again while saving.
      const latestPending = pendingConfigRef.current as { id: string; config: BaseConfigDTO } | null;
      const newerConfig = latestPending?.id === id ? latestPending.config : null;
      const merged = newerConfig ? { ...saved, config: newerConfig } : saved;
      setBases((list) => list.map((item) => (item.id === saved.id ? merged : item)));
      setBase((current) => (current && current.id === saved.id ? { ...current, ...merged } : current));
      if (!newerConfig) await reloadRows(id, pending.config);
      if (baseIdRef.current === id && !latestPending && !saveTimerRef.current) {
        setSaveState('saved');
      }
    } catch (error) {
      if (baseIdRef.current === id) setSaveState('error');
      toast.error(errorMessage(error, locale));
    }
  }, [locale, patchBase, reloadRows]);

  const applyConfig = useCallback(
    (updater: (previous: BaseConfigDTO) => BaseConfigDTO) => {
      const id = baseIdRef.current;
      const previous = configRef.current;
      if (!id || !previous) return;
      const next = updater(previous);
      if (next === previous) return;
      configRef.current = next;
      setConfig(next);
      pendingConfigRef.current = { id, config: next };
      setSaveState('saving');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushConfig();
      }, 350);
    },
    [flushConfig],
  );

  const flushMeta = useCallback(async () => {
    const pending = pendingMetaRef.current;
    pendingMetaRef.current = null;
    if (!pending) return;
    const { id, patch } = pending;
    if (patch.name === undefined && patch.description === undefined) return;
    if (baseIdRef.current === id) setSaveState('saving');
    try {
      const saved = await patchBase(id, patch);
      // Keep any newer local metadata typed while the request was in flight.
      const latestPending = pendingMetaRef.current as { id: string; patch: { name?: string; description?: string } } | null;
      const localPatch = latestPending?.id === id ? latestPending.patch : {};
      setBases((list) => list.map((item) => (item.id === saved.id ? { ...item, ...saved, ...localPatch } : item)));
      setBase((current) => (current && current.id === saved.id ? { ...current, ...saved, ...localPatch } : current));
      if (
        baseIdRef.current === id &&
        !(pendingConfigRef.current as unknown) &&
        !latestPending &&
        !saveTimerRef.current &&
        !metaTimerRef.current
      ) {
        setSaveState('saved');
      }
    } catch (error) {
      if (baseIdRef.current === id) setSaveState('error');
      toast.error(errorMessage(error, locale));
    }
  }, [locale, patchBase]);

  const updateMeta = useCallback(
    (patch: { name?: string; description?: string }) => {
      const id = baseIdRef.current;
      if (!id) return;
      setBase((current) => (current && current.id === id ? { ...current, ...patch } : current));
      setBases((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
      const previous = pendingMetaRef.current?.id === id ? pendingMetaRef.current.patch : {};
      pendingMetaRef.current = { id, patch: { ...previous, ...patch } };
      if (metaTimerRef.current) window.clearTimeout(metaTimerRef.current);
      metaTimerRef.current = window.setTimeout(() => {
        metaTimerRef.current = null;
        void flushMeta();
      }, 500);
    },
    [flushMeta],
  );

  const flushPending = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (metaTimerRef.current) {
      window.clearTimeout(metaTimerRef.current);
      metaTimerRef.current = null;
    }
    // Flush both pending patches for the base that owned them before switching.
    await Promise.all([flushConfig(), flushMeta()]);
  }, [flushConfig, flushMeta]);

  const selectBase = useCallback(async (id: string) => {
    // Save pending edits while baseIdRef still points at the old Base.
    await flushPending();
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    baseIdRef.current = id;
    configRef.current = null;
    setSelectedId(id);
    setRows([]);
    setRowsLoading(true);
    try {
      const result = await apiFetch<{ base: BaseDTO; rows: BaseRowDTO[] }>(`/api/negar/bases/${id}`);
      if (loadSeqRef.current !== seq) return;
      baseVersionRef.current = result.base.version;
      setBase(result.base);
      setConfig(result.base.config);
      configRef.current = result.base.config;
      setRows(result.rows);
      setSaveState('idle');
    } catch (error) {
      if (loadSeqRef.current === seq) toast.error(errorMessage(error, locale));
    } finally {
      if (loadSeqRef.current === seq) setRowsLoading(false);
    }
  }, [flushPending, locale]);

  // Load the base list whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setListLoading(true);
    void (async () => {
      try {
        const result = await apiFetch<{ bases: BaseDTO[] }>('/api/negar/bases');
        if (cancelled) return;
        setBases(result.bases);
        const firstId = baseIdRef.current && result.bases.some((b) => b.id === baseIdRef.current)
          ? baseIdRef.current
          : result.bases[0]?.id ?? null;
        if (firstId) void selectBase(firstId);
        else {
          baseIdRef.current = null;
          configRef.current = null;
          setBase(null);
          setConfig(null);
          setSelectedId(null);
          setRows([]);
        }
      } catch (error) {
        if (!cancelled) toast.error(errorMessage(error, locale));
      } finally {
        if (!cancelled) setListLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Flush pending debounced saves when closing or unmounting.
  useEffect(() => {
    if (open) return;
    void flushPending();
  }, [open, flushPending]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (metaTimerRef.current) window.clearTimeout(metaTimerRef.current);
      void flushPending();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (open) setCalendarView(todayView(calendar));
  }, [calendar, open]);

  const createBase = async () => {
    try {
      const { base: created } = await apiFetch<{ base: BaseDTO }>('/api/negar/bases', {
        method: 'POST',
        body: { name: t('baseDefaultName'), description: '' },
      });
      setBases((list) => [...list, created]);
      await selectBase(created.id);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    // Drop pending edits for the Base being deleted instead of saving them onto another Base.
    if (pendingConfigRef.current?.id === targetId) {
      pendingConfigRef.current = null;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    }
    if (pendingMetaRef.current?.id === targetId) {
      pendingMetaRef.current = null;
      if (metaTimerRef.current) {
        window.clearTimeout(metaTimerRef.current);
        metaTimerRef.current = null;
      }
    }
    if (baseIdRef.current === targetId) await flushPending();
    try {
      await apiFetch(`/api/negar/bases/${targetId}`, { method: 'DELETE' });
      const remaining = bases.filter((item) => item.id !== targetId);
      setBases(remaining);
      setDeleteTarget(null);
      toast.success(t('baseDeletedToast'));
      if (baseIdRef.current === targetId) {
        baseIdRef.current = null;
        configRef.current = null;
        if (remaining[0]) await selectBase(remaining[0].id);
        else {
          setBase(null);
          setConfig(null);
          setSelectedId(null);
          setRows([]);
        }
      }
    } catch (error) {
      toast.error(errorMessage(error, locale));
    }
  };

  const patchRow = useCallback(
    (noteId: string, patch: Partial<BaseRowDTO>) => {
      setRows((list) => list.map((row) => (row.id === noteId ? { ...row, ...patch } : row)));
    },
    [],
  );

  // Recompute rows after an inline edit so filters, sorts and derived fields stay accurate.
  const rowsChangedByEdit = useCallback(() => {
    const id = baseIdRef.current;
    const current = configRef.current;
    if (id && current) void reloadRows(id, current);
    void useWorkspaceStore.getState().refresh().catch(() => {});
  }, [reloadRows]);

  const openNote = (noteId: string) => {
    useUiStore.getState().openNote(noteId);
    onOpenChange(false);
  };

  const availableColumns = useMemo(() => {
    const keys: string[] = ['title', 'folder', 'tags', 'updatedAt', 'createdAt', 'dailyDate'];
    for (const def of definitions) keys.push(`prop:${def.id}`);
    return keys;
  }, [definitions]);

  const filterKeyOptions = useMemo(
    () => [...FILTER_KEYS, ...definitions.map((def) => `prop:${def.id}`)],
    [definitions],
  );
  const sortKeyOptions = useMemo(
    () => [...SORT_KEYS, ...definitions.filter((def) => def.type !== 'checkbox' && def.type !== 'multiselect').map((def) => `prop:${def.id}`)],
    [definitions],
  );

  const visibleColumns = config?.columns ?? [];
  const Chevron = dir === 'rtl' ? ChevronRight : ChevronLeft;

  const renderCell = (row: BaseRowDTO, key: string) => {
    if (key === 'title') return <TitleCell row={row} onPatch={patchRow} onCommitted={rowsChangedByEdit} />;
    if (key === 'folder') {
      return (
        <select
          className="w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-[12px] hover:border-line focus:border-primary focus:outline-none"
          value={row.folderId}
          onChange={(event) => {
            const folderId = event.target.value;
            void apiFetch('/api/negar/move', {
              method: 'POST',
              body: { itemType: 'note', itemId: row.id, mode: 'inside', targetId: folderId },
            })
              .then(() => {
                const folder = folders.find((item) => item.id === folderId);
                patchRow(row.id, { folderId });
                if (folder) {
                  setRows((list) =>
                    list.map((item) =>
                      item.id === row.id ? { ...item, folderId, folderPath: [...(item.folderPath.slice(0, -1) ?? []), folder.name].slice(-1) } : item,
                    ),
                  );
                }
                rowsChangedByEdit();
              })
              .catch((error) => toast.error(errorMessage(error, locale)));
          }}
        >
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
        </select>
      );
    }
    if (key === 'tags') {
      return <TagsCell row={row} tags={tags} onPatch={patchRow} onCommitted={rowsChangedByEdit} />;
    }
    if (key.startsWith('prop:')) {
      const def = findDefinition(key, definitions);
      if (!def) return <span className="text-muted">{t('baseNoValues')}</span>;
      return (
        <PropertyCell
          row={row}
          definition={def}
          locale={locale}
          calendar={calendar}
          onPatch={patchRow}
          onCommitted={rowsChangedByEdit}
        />
      );
    }
    return (
      <span className="block truncate px-1 text-[12px] text-muted" title={formatValueForKey(row, key, definitions, locale, calendar, t)}>
        {formatValueForKey(row, key, definitions, locale, calendar, t)}
      </span>
    );
  };

  /* ------------------------------ table render ----------------------------- */

  const startColumnResize = (key: string, event: React.PointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const originBaseId = baseIdRef.current;
    const startX = event.clientX;
    const startWidth = config?.columnWidths[key] ?? (key === 'title' ? 280 : 150);
    const rtl = document.dir === 'rtl';
    let last = startWidth;
    const onMove = (moveEvent: PointerEvent) => {
      if (baseIdRef.current !== originBaseId) return;
      const dx = moveEvent.clientX - startX;
      last = Math.max(72, Math.min(720, Math.round(startWidth + (rtl ? -dx : dx))));
      setConfig((current) => (current ? { ...current, columnWidths: { ...current.columnWidths, [key]: last } } : current));
      if (configRef.current) {
        configRef.current = {
          ...configRef.current,
          columnWidths: { ...configRef.current.columnWidths, [key]: last },
        };
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (baseIdRef.current !== originBaseId) return;
      const base = configRef.current;
      if (base) applyConfig(() => ({ ...base, columnWidths: { ...base.columnWidths, [key]: last } }));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const toggleSort = (key: string) => {
    applyConfig((previous) => {
      const existing = previous.sorts.find((sort) => sort.key === key);
      let next: BaseSort[];
      if (!existing) next = [...previous.sorts, { key, direction: 'asc' as const }].slice(0, 5);
      else if (existing.direction === 'asc') {
        next = previous.sorts.map((sort) => (sort.key === key ? { ...sort, direction: 'desc' } : sort));
      } else {
        next = previous.sorts.filter((sort) => sort.key !== key);
      }
      return { ...previous, sorts: next };
    });
  };

  const groupBy = config?.groupBy ?? 'none';
  const groupedRows = useMemo(() => {
    if (!config) return [] as Array<{ key: string; rows: BaseRowDTO[] }>;
    if (config.groupBy === 'none') return [{ key: '', rows }];
    const map = new Map<string, BaseRowDTO[]>();
    for (const row of rows) {
      const raw = formatValueForKey(row, config.groupBy, definitions, locale, calendar, t);
      const key = raw === t('baseNoValues') ? t('baseNoValues') : raw || t('baseNoValues');
      const list = map.get(key) ?? [];
      list.push(row);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([key, list]) => ({ key, rows: list }));
  }, [calendar, config, definitions, locale, rows, t]);

  const summarize = (key: string): string => {
    const kind = config?.summaries[key];
    if (!kind) return '';
    if (kind === 'count') return String(rows.length);
    if (kind === 'filled') {
      return String(rows.filter((row) => formatValueForKey(row, key, definitions, locale, calendar, t) !== t('baseNoValues')).length);
    }
    const values: number[] = [];
    if (key.startsWith('prop:')) {
      for (const row of rows) {
        const value = row.properties[key.slice(5)];
        const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
        if (Number.isFinite(num)) values.push(num);
      }
    }
    if (values.length === 0) return '—';
    if (kind === 'sum') return String(Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100);
    if (kind === 'avg') return String(Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100);
    if (kind === 'min') return String(Math.min(...values));
    if (kind === 'max') return String(Math.max(...values));
    return '';
  };

  const calendarCells = useMemo(() => {
    if (!config || config.view !== 'calendar') return null;
    const month = buildCalendarMonth(calendarView, locale);
    const byDate = new Map<string, BaseRowDTO[]>();
    for (const row of rows) {
      const date = rowCalendarDate(row, config.calendarDateKey);
      if (!date) continue;
      const list = byDate.get(date) ?? [];
      list.push(row);
      byDate.set(date, list);
    }
    return { month, byDate };
  }, [calendarView, config, locale, rows]);

  if (!open) return null;

  const saveBadge =
    saveState === 'saving' ? (
      <span className="flex items-center gap-1 text-[12.5px] text-muted">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
        {t('baseSaving')}
      </span>
    ) : saveState === 'saved' ? (
      <span className="flex items-center gap-1 text-[12.5px] text-emerald-600">
        <Check className="h-3 w-3" aria-hidden />
        {t('baseSaved')}
      </span>
    ) : saveState === 'error' ? (
      <span className="text-[12.5px] text-danger">{t('saveErrorToast')}</span>
    ) : null;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('basesTitle')}
      description={t('basesDescription')}
      size="full"
      headerIcon={<Table2 className="h-4.5 w-4.5" aria-hidden />}
    >
      <div className="flex h-[68vh] min-h-[420px] gap-4">
        {/* Bases list */}
        <aside className="hidden w-48 shrink-0 flex-col border-e border-line pe-3 sm:flex">
          <Button variant="soft" size="sm" onClick={() => void createBase()} className="mb-2 w-full">
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {t('baseNew')}
          </Button>
          <div className="scrollbar-thin min-h-0 flex-1 space-y-1 overflow-y-auto">
            {listLoading && bases.length === 0 ? (
              <p className="px-2 py-3 text-[12.5px] text-muted">{t('baseLoading')}</p>
            ) : null}
            {bases.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void selectBase(item.id)}
                className={`flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-start text-[12px] transition ${
                  item.id === selectedId
                    ? 'bg-primary-soft font-semibold text-primary-strong'
                    : 'text-ink/80 hover:bg-surface-2'
                }`}
              >
                <Table2 className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden />
                <span className="truncate">{item.name || t('baseDefaultName')}</span>
              </button>
            ))}
          </div>
          {bases.length > 0 ? (
            <div className="mt-2 rounded-lg bg-surface-2/70 px-2 py-1.5 text-[12px] text-muted sm:hidden">
              <select
                className={selectClass}
                value={selectedId ?? ''}
                onChange={(event) => void selectBase(event.target.value)}
              >
                {bases.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </aside>

        {/* Base content */}
        <div className="flex min-w-0 flex-1 flex-col">
          {!base || !config ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
                <Table2 className="h-5 w-5" aria-hidden />
              </span>
              <p className="mt-3 text-sm font-semibold text-ink">{t('baseEmptyTitle')}</p>
              <p className="mt-1 max-w-sm text-xs leading-6 text-muted">{t('baseEmptyBody')}</p>
              <Button variant="primary" className="mt-4" onClick={() => void createBase()}>
                <Plus className="h-4 w-4" aria-hidden />
                {t('baseNew')}
              </Button>
            </div>
          ) : (
            <>
              {/* Base header */}
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <input
                    value={base.name}
                    placeholder={t('baseNamePlaceholder')}
                    aria-label={t('baseNamePlaceholder')}
                    onChange={(event) => updateMeta({ name: event.target.value })}
                    onBlur={() => {
                      if (!base.name.trim()) updateMeta({ name: t('baseDefaultName') });
                    }}
                    className="w-full border-none bg-transparent px-0 py-0.5 text-base font-bold text-ink outline-none placeholder:text-muted/50"
                  />
                  <input
                    value={base.description}
                    placeholder={t('baseDescriptionPlaceholder')}
                    aria-label={t('baseDescriptionPlaceholder')}
                    onChange={(event) => updateMeta({ description: event.target.value })}
                    className="w-full border-none bg-transparent px-0 py-0.5 text-[12px] text-muted outline-none placeholder:text-muted/50"
                  />
                </div>
                <div className="flex items-center gap-2">
                  {saveBadge}
                  <Button variant="ghost" size="sm" onClick={() => void reloadRows(base.id, config)} aria-label={t('refresh')}>
                    <RefreshCw className={`h-3.5 w-3.5 ${rowsLoading ? 'animate-spin' : ''}`} aria-hidden />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(base)} aria-label={t('baseDeleteTitle')}>
                    <Trash2 className="h-3.5 w-3.5 text-danger" aria-hidden />
                  </Button>
                </div>
              </div>

              {deleteTarget && deleteTarget.id === base.id ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                  <span className="min-w-0 flex-1">
                    {t('baseDeleteBody', { name: deleteTarget.name || t('baseDefaultName') })}
                  </span>
                  <Button variant="danger" size="sm" onClick={() => void confirmDelete()}>
                    {t('delete')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
                    {t('cancel')}
                  </Button>
                </div>
              ) : null}

              {/* View switcher + options toggle */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="segmented" role="group" aria-label={t('baseColumns')}>
                  {(
                    [
                      { value: 'table', label: t('baseViewTable'), icon: <Table2 className="h-3.5 w-3.5" aria-hidden /> },
                      { value: 'cards', label: t('baseViewCards'), icon: <LayoutGrid className="h-3.5 w-3.5" aria-hidden /> },
                      { value: 'list', label: t('baseViewList'), icon: <List className="h-3.5 w-3.5" aria-hidden /> },
                      { value: 'calendar', label: t('baseViewCalendar'), icon: <CalendarDays className="h-3.5 w-3.5" aria-hidden /> },
                      { value: 'gallery', label: t('baseViewGallery'), icon: <Images className="h-3.5 w-3.5" aria-hidden /> },
                      { value: 'board', label: t('baseViewBoard'), icon: <Kanban className="h-3.5 w-3.5" aria-hidden /> },
                    ] as Array<{ value: BaseViewType; label: string; icon: React.ReactNode }>
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={config.view === option.value}
                      onClick={() => applyConfig((previous) => ({ ...previous, view: option.value }))}
                    >
                      {option.icon}
                      {option.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowOptions((value) => !value)}
                  aria-expanded={showOptions}
                  className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
                    showOptions ? 'bg-primary-soft text-primary-strong' : 'text-muted hover:bg-surface-2 hover:text-ink'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
                  {t('baseColumns')} · {t('baseFilters')} · {t('baseSorts')}
                </button>
                <span className="ms-auto rounded-full bg-surface-2 px-2 py-0.5 text-[12.5px] text-muted">
                  {t('baseRowsCount', { count: rows.length })}
                </span>
              </div>

              {/* Saved views + CSV export */}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {config.savedViews.length > 0 ? (
                  <>
                    <select
                      aria-label={t('baseSavedViews')}
                      className="h-8 max-w-[180px] rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink outline-none focus:border-primary"
                      value={config.activeViewId ?? ''}
                      onChange={(event) => {
                        const id = event.target.value;
                        applyConfig((previous) => {
                          if (!id) return { ...previous, activeViewId: null };
                          const view = previous.savedViews.find((item) => item.id === id);
                          if (!view) return previous;
                          return { ...previous, ...view.config, savedViews: previous.savedViews, activeViewId: view.id };
                        });
                      }}
                    >
                      <option value="">{t('baseSavedViews')}</option>
                      {config.savedViews.map((view) => (
                        <option key={view.id} value={view.id}>
                          {view.name}
                        </option>
                      ))}
                    </select>
                    {config.activeViewId ? (
                      <button
                        type="button"
                        aria-label={t('baseRemove')}
                        title={t('baseRemove')}
                        onClick={() =>
                          applyConfig((previous) => ({
                            ...previous,
                            savedViews: previous.savedViews.filter((view) => view.id !== previous.activeViewId),
                            activeViewId: null,
                          }))
                        }
                        className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    ) : null}
                  </>
                ) : null}
                <input
                  value={viewName}
                  onChange={(event) => setViewName(event.target.value)}
                  placeholder={t('baseSavedViewName')}
                  aria-label={t('baseSavedViewName')}
                  className="h-8 w-36 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink outline-none focus:border-primary"
                />
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => {
                    const id = crypto.randomUUID();
                    const name = viewName.trim() || t('baseSavedViewDefault', { n: config.savedViews.length + 1 });
                    const { savedViews: _saved, activeViewId: _active, ...portion } = config;
                    applyConfig((previous) => ({
                      ...previous,
                      savedViews: [...previous.savedViews, { id, name, config: portion }].slice(-20),
                      activeViewId: id,
                    }));
                    setViewName('');
                  }}
                >
                  <Save className="h-3.5 w-3.5" aria-hidden />
                  {t('baseSaveView')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const header = visibleColumns.map((key) => columnLabel(key, definitions, t));
                    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
                    const lines = rows.map((row) =>
                      visibleColumns
                        .map((key) => escape(formatValueForKey(row, key, definitions, locale, calendar, t)))
                        .join(','),
                    );
                    const csv = `\uFEFF${[header.map(escape).join(','), ...lines].join('\r\n')}`;
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `${(base?.name || 'base').replace(/[\\/:*?"<>|]+/g, '-')}.csv`;
                    link.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden />
                  {t('baseCsvExport')}
                </Button>
              </div>

              {/* View options */}
              {showOptions ? (
                <div className="scrollbar-thin mt-2 max-h-[34%] shrink-0 space-y-3 overflow-y-auto rounded-xl border border-line bg-surface-2/40 p-3">
                  {/* Scope */}
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[160px]">
                      <label className="mb-1 block text-[12.5px] font-semibold text-muted" htmlFor="base-scope-folder">
                        {t('baseScope')}
                      </label>
                      <select
                        id="base-scope-folder"
                        className={selectClass}
                        value={config.folderIds?.[0] ?? ''}
                        onChange={(event) => {
                          const value = event.target.value;
                          applyConfig((previous) => ({
                            ...previous,
                            folderIds: value ? [value] : null,
                          }));
                        }}
                      >
                        <option value="">{t('baseScopeAll')}</option>
                        {folders.map((folder) => (
                          <option key={folder.id} value={folder.id}>
                            {folder.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {config.folderIds ? (
                      <label className="flex cursor-pointer items-center gap-1.5 pb-2 text-[12px] text-ink">
                        <input
                          type="checkbox"
                          checked={config.includeSubfolders}
                          onChange={(event) =>
                            applyConfig((previous) => ({ ...previous, includeSubfolders: event.target.checked }))
                          }
                        />
                        {t('baseIncludeSubfolders')}
                      </label>
                    ) : null}
                  </div>

                  {/* Group by */}
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[170px]">
                      <label className="mb-1 block text-[12.5px] font-semibold text-muted" htmlFor="base-group-by">
                        {t('baseGroupBy')}
                      </label>
                      <select
                        id="base-group-by"
                        className={selectClass}
                        value={config.groupBy}
                        onChange={(event) =>
                          applyConfig((previous) => ({ ...previous, groupBy: event.target.value }))
                        }
                      >
                        <option value="none">{t('baseGroupNone')}</option>
                        {filterKeyOptions.map((key) => (
                          <option key={key} value={key}>
                            {columnLabel(key, definitions, t)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="min-w-[220px] flex-1">
                      <span className="mb-1 block text-[12.5px] font-semibold text-muted">{t('baseSummaries')}</span>
                      <div className="flex flex-wrap gap-1.5">
                        {visibleColumns.map((key) => (
                          <label key={key} className="flex items-center gap-1 rounded-lg border border-line bg-surface px-1.5 py-1 text-[12px] text-muted">
                            <span className="max-w-[90px] truncate">{columnLabel(key, definitions, t)}</span>
                            <select
                              aria-label={`${t('baseSummaries')} ${columnLabel(key, definitions, t)}`}
                              className="bg-transparent text-[12px] text-ink outline-none"
                              value={config.summaries[key] ?? ''}
                              onChange={(event) => {
                                const value = event.target.value;
                                applyConfig((previous) => {
                                  const summaries = { ...previous.summaries };
                                  if (!value) delete summaries[key];
                                  else summaries[key] = value as BaseConfigDTO['summaries'][string];
                                  return { ...previous, summaries };
                                });
                              }}
                            >
                              <option value="">{t('baseSummaryNone')}</option>
                              <option value="count">{t('baseSummaryCount')}</option>
                              <option value="filled">{t('baseSummaryFilled')}</option>
                              <option value="sum">{t('baseSummarySum')}</option>
                              <option value="avg">{t('baseSummaryAvg')}</option>
                              <option value="min">{t('baseSummaryMin')}</option>
                              <option value="max">{t('baseSummaryMax')}</option>
                            </select>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Filters */}
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1 text-[12.5px] font-semibold text-muted">
                        <Filter className="h-3.5 w-3.5" aria-hidden />
                        {t('baseFilters')}
                      </span>
                      {config.filters.length > 1 ? (
                        <select
                          className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[12.5px] text-ink"
                          aria-label={t('baseFilters')}
                          value={config.filterMode}
                          onChange={(event) =>
                            applyConfig((previous) => ({
                              ...previous,
                              filterMode: event.target.value === 'or' ? 'or' : 'and',
                            }))
                          }
                        >
                          <option value="and">{t('baseFilterModeAnd')}</option>
                          <option value="or">{t('baseFilterModeOr')}</option>
                        </select>
                      ) : null}
                      <button
                        type="button"
                        className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12.5px] font-medium text-primary hover:bg-primary-soft"
                        onClick={() =>
                          applyConfig((previous) => ({
                            ...previous,
                            filters: [
                              ...previous.filters,
                              { key: 'title', op: 'contains' as const, value: '' },
                            ].slice(0, 30),
                          }))
                        }
                      >
                        <Plus className="h-3 w-3" aria-hidden />
                        {t('baseAddFilter')}
                      </button>
                    </div>
                    {config.filters.length === 0 ? (
                      <p className="text-[12.5px] text-muted">{t('baseNoValues')}</p>
                    ) : (
                      <div className="space-y-1.5">
                        {config.filters.map((filter, index) => {
                          const ops = opsForKey(filter.key, definitions);
                          const noValue = filter.op === 'isEmpty' || filter.op === 'isNotEmpty';
                          const def = findDefinition(filter.key, definitions);
                          const valueIsDate = filter.key === 'dailyDate' || def?.type === 'date';
                          const valueIsNumber = def?.type === 'number';
                          const valueIsSelect = def?.type === 'select' || def?.type === 'checkbox';
                          const valueInputType = valueIsDate
                            ? 'date'
                            : valueIsNumber
                              ? 'number'
                              : 'text';
                          return (
                            <div key={index} className="flex flex-wrap items-center gap-1.5">
                              <select
                                className="rounded-md border border-line bg-surface px-1.5 py-1 text-[12px] text-ink"
                                aria-label={t('baseFilters')}
                                value={filter.key}
                                onChange={(event) => {
                                  const key = event.target.value;
                                  const nextOps = opsForKey(key, definitions);
                                  applyConfig((previous) => ({
                                    ...previous,
                                    filters: previous.filters.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? { ...item, key, op: nextOps.includes(item.op) ? item.op : nextOps[0], value: '' }
                                        : item,
                                    ),
                                  }));
                                }}
                              >
                                {filterKeyOptions.map((key) => (
                                  <option key={key} value={key}>
                                    {columnLabel(key, definitions, t)}
                                  </option>
                                ))}
                              </select>
                              <select
                                className="rounded-md border border-line bg-surface px-1.5 py-1 text-[12px] text-ink"
                                aria-label={t('baseFilters')}
                                value={filter.op}
                                onChange={(event) =>
                                  applyConfig((previous) => ({
                                    ...previous,
                                    filters: previous.filters.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? { ...item, op: event.target.value as BaseFilterOperator }
                                        : item,
                                    ),
                                  }))
                                }
                              >
                                {ops.map((op) => (
                                  <option key={op} value={op}>
                                    {t(OP_LABEL[op] as never)}
                                  </option>
                                ))}
                              </select>
                              {!noValue ? (
                                valueIsSelect && def ? (
                                  <select
                                    className="w-32 rounded-md border border-line bg-surface px-1.5 py-1 text-[12px] text-ink"
                                    aria-label={t('baseFilterValuePlaceholder')}
                                    value={filter.value ?? ''}
                                    onChange={(event) =>
                                      applyConfig((previous) => ({
                                        ...previous,
                                        filters: previous.filters.map((item, itemIndex) =>
                                          itemIndex === index ? { ...item, value: event.target.value } : item,
                                        ),
                                      }))
                                    }
                                  >
                                    <option value="">{t('baseSelect')}</option>
                                    {def.type === 'checkbox'
                                      ? [
                                          <option key="true" value="true">
                                            {t('baseYes')}
                                          </option>,
                                          <option key="false" value="false">
                                            {t('baseNo')}
                                          </option>,
                                        ]
                                      : def.options.map((option) => (
                                          <option key={option} value={option}>
                                            {option}
                                          </option>
                                        ))}
                                  </select>
                                ) : (
                                  <input
                                    type={valueInputType}
                                    dir={valueInputType === 'text' ? undefined : 'ltr'}
                                    className="w-32 rounded-md border border-line bg-surface px-2 py-1 text-[12px] text-ink outline-none focus:border-primary"
                                    placeholder={t('baseFilterValuePlaceholder')}
                                    aria-label={t('baseFilterValuePlaceholder')}
                                    value={filter.value ?? ''}
                                    onChange={(event) =>
                                      applyConfig((previous) => ({
                                        ...previous,
                                        filters: previous.filters.map((item, itemIndex) =>
                                          itemIndex === index ? { ...item, value: event.target.value } : item,
                                        ),
                                      }))
                                    }
                                  />
                                )
                              ) : null}
                              <button
                                type="button"
                                aria-label={t('baseRemove')}
                                className="rounded-md p-1 text-muted hover:bg-danger-soft hover:text-danger"
                                onClick={() =>
                                  applyConfig((previous) => ({
                                    ...previous,
                                    filters: previous.filters.filter((_, itemIndex) => itemIndex !== index),
                                  }))
                                }
                              >
                                <X className="h-3.5 w-3.5" aria-hidden />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Sorts */}
                  <div>
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="flex items-center gap-1 text-[12.5px] font-semibold text-muted">
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                        {t('baseSorts')}
                      </span>
                      <button
                        type="button"
                        className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12.5px] font-medium text-primary hover:bg-primary-soft disabled:opacity-40"
                        disabled={config.sorts.length >= 5}
                        onClick={() =>
                          applyConfig((previous) => ({
                            ...previous,
                            sorts: [...previous.sorts, { key: 'title', direction: 'asc' as const }],
                          }))
                        }
                      >
                        <Plus className="h-3 w-3" aria-hidden />
                        {t('baseAddSort')}
                      </button>
                    </div>
                    {config.sorts.length === 0 ? (
                      <p className="text-[12.5px] text-muted">{t('baseNoValues')}</p>
                    ) : (
                      <div className="space-y-1.5">
                        {config.sorts.map((sort, index) => (
                          <div key={`${sort.key}-${index}`} className="flex flex-wrap items-center gap-1.5">
                            <select
                              className="rounded-md border border-line bg-surface px-1.5 py-1 text-[12px] text-ink"
                              aria-label={t('baseSorts')}
                              value={sort.key}
                              onChange={(event) =>
                                applyConfig((previous) => ({
                                  ...previous,
                                  sorts: previous.sorts.map((item, itemIndex) =>
                                    itemIndex === index ? { ...item, key: event.target.value } : item,
                                  ),
                                }))
                              }
                            >
                              {sortKeyOptions.map((key) => (
                                <option key={key} value={key}>
                                  {columnLabel(key, definitions, t)}
                                </option>
                              ))}
                            </select>
                            <select
                              className="rounded-md border border-line bg-surface px-1.5 py-1 text-[12px] text-ink"
                              aria-label={t('baseSorts')}
                              value={sort.direction}
                              onChange={(event) =>
                                applyConfig((previous) => ({
                                  ...previous,
                                  sorts: previous.sorts.map((item, itemIndex) =>
                                    itemIndex === index
                                      ? { ...item, direction: event.target.value === 'desc' ? 'desc' : 'asc' }
                                      : item,
                                  ),
                                }))
                              }
                            >
                              <option value="asc">{t('baseSortAsc')}</option>
                              <option value="desc">{t('baseSortDesc')}</option>
                            </select>
                            <button
                              type="button"
                              aria-label={t('baseMoveUp')}
                              disabled={index === 0}
                              className="rounded-md p-1 text-muted hover:bg-surface disabled:opacity-30"
                              onClick={() =>
                                applyConfig((previous) => {
                                  if (index === 0) return previous;
                                  const next = [...previous.sorts];
                                  [next[index - 1], next[index]] = [next[index], next[index - 1]];
                                  return { ...previous, sorts: next };
                                })
                              }
                            >
                              <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                            </button>
                            <button
                              type="button"
                              aria-label={t('baseMoveDown')}
                              disabled={index === config.sorts.length - 1}
                              className="rounded-md p-1 text-muted hover:bg-surface disabled:opacity-30"
                              onClick={() =>
                                applyConfig((previous) => {
                                  if (index >= previous.sorts.length - 1) return previous;
                                  const next = [...previous.sorts];
                                  [next[index + 1], next[index]] = [next[index], next[index + 1]];
                                  return { ...previous, sorts: next };
                                })
                              }
                            >
                              <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                            </button>
                            <button
                              type="button"
                              aria-label={t('baseRemove')}
                              className="rounded-md p-1 text-muted hover:bg-danger-soft hover:text-danger"
                              onClick={() =>
                                applyConfig((previous) => ({
                                  ...previous,
                                  sorts: previous.sorts.filter((_, itemIndex) => itemIndex !== index),
                                }))
                              }
                            >
                              <X className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Columns */}
                  {config.view !== 'calendar' ? (
                    <div>
                      <p className="mb-1.5 flex items-center gap-1 text-[12.5px] font-semibold text-muted">
                        <Columns3 className="h-3.5 w-3.5" aria-hidden />
                        {t('baseColumns')}
                        <span className="font-normal text-muted/80"> — {t('baseColumnsHint')}</span>
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {availableColumns.map((key) => {
                          const index = config.columns.indexOf(key);
                          const included = index >= 0;
                          const isTitle = key === 'title';
                          return (
                            <span
                              key={key}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12.5px] ${
                                included
                                  ? 'border-primary/30 bg-primary-soft text-primary-strong'
                                  : 'border-line bg-surface text-muted'
                              }`}
                            >
                              <label className="flex cursor-pointer items-center gap-1">
                                <input
                                  type="checkbox"
                                  className="h-3 w-3 accent-[var(--primary)]"
                                  checked={included}
                                  disabled={isTitle}
                                  onChange={(event) =>
                                    applyConfig((previous) => {
                                      const columns = event.target.checked
                                        ? [...previous.columns, key]
                                        : previous.columns.filter((item) => item !== key);
                                      return { ...previous, columns };
                                    })
                                  }
                                />
                                {columnLabel(key, definitions, t)}
                              </label>
                              {included && !isTitle ? (
                                <>
                                  <button
                                    type="button"
                                    aria-label={t('baseMoveUp')}
                                    disabled={index === 0}
                                    className="text-muted hover:text-ink disabled:opacity-30"
                                    onClick={() =>
                                      applyConfig((previous) => {
                                        const next = [...previous.columns];
                                        const at = next.indexOf(key);
                                        if (at <= 0) return previous;
                                        [next[at - 1], next[at]] = [next[at], next[at - 1]];
                                        return { ...previous, columns: next };
                                      })
                                    }
                                  >
                                    <Chevron className="h-3 w-3 rtl:rotate-180" aria-hidden />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t('baseMoveDown')}
                                    disabled={index === config.columns.length - 1}
                                    className="text-muted hover:text-ink disabled:opacity-30"
                                    onClick={() =>
                                      applyConfig((previous) => {
                                        const next = [...previous.columns];
                                        const at = next.indexOf(key);
                                        if (at < 0 || at >= next.length - 1) return previous;
                                        [next[at + 1], next[at]] = [next[at], next[at + 1]];
                                        return { ...previous, columns: next };
                                      })
                                    }
                                  >
                                    <Chevron className="h-3 w-3 rotate-180 rtl:rotate-0" aria-hidden />
                                  </button>
                                </>
                              ) : null}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="min-w-[180px]">
                        <label className="mb-1 block text-[12.5px] font-semibold text-muted" htmlFor="base-calendar-key">
                          {t('baseViewCalendar')}
                        </label>
                        <select
                          id="base-calendar-key"
                          className={selectClass}
                          value={config.calendarDateKey}
                          onChange={(event) =>
                            applyConfig((previous) => ({ ...previous, calendarDateKey: event.target.value }))
                          }
                        >
                          {sortKeyOptions.map((key) => (
                            <option key={key} value={key}>
                              {columnLabel(key, definitions, t)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Data */}
              <div className="scrollbar-thin mt-3 min-h-0 flex-1 overflow-auto rounded-xl border border-line">
                {rowsLoading && rows.length === 0 ? (
                  <div className="flex h-full items-center justify-center gap-2 text-xs text-muted" role="status">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    {t('baseLoading')}
                  </div>
                ) : config.view === 'table' ? (
                  rows.length === 0 ? (
                    <p className="p-6 text-center text-xs text-muted">{t('baseNoRows')}</p>
                  ) : (
                    <table className="w-full border-collapse text-[12px]" style={{ tableLayout: 'fixed' }}>
                      <colgroup>
                        {visibleColumns.map((key) => (
                          <col key={key} style={{ width: config.columnWidths[key] ?? (key === 'title' ? 280 : 150) }} />
                        ))}
                      </colgroup>
                      <thead className="sticky top-0 z-10 bg-surface-2">
                        <tr>
                          {visibleColumns.map((key) => {
                            const activeSort = config.sorts.find((sort) => sort.key === key);
                            return (
                              <th
                                key={key}
                                className="relative border-b border-s border-line px-2 py-1.5 text-start text-[12.5px] font-semibold text-ink"
                                scope="col"
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleSort(key)}
                                  className="flex w-full items-center gap-1 text-start hover:text-primary-strong"
                                  title={t('baseSorts')}
                                >
                                  <span className="truncate">{columnLabel(key, definitions, t)}</span>
                                  {activeSort ? (
                                    activeSort.direction === 'asc' ? (
                                      <ArrowUp className="h-3 w-3 shrink-0" aria-hidden />
                                    ) : (
                                      <ArrowDown className="h-3 w-3 shrink-0" aria-hidden />
                                    )
                                  ) : null}
                                </button>
                                <span
                                  role="separator"
                                  aria-orientation="vertical"
                                  aria-label={t('baseColumns')}
                                  onPointerDown={(event) => startColumnResize(key, event)}
                                  className="absolute inset-y-0 end-0 w-1.5 cursor-col-resize hover:bg-primary/30"
                                />
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {groupedRows.map((group) => (
                          <Fragment key={group.key || '__all__'}>
                            {groupBy !== 'none' ? (
                              <tr className="border-b border-line bg-surface-2/60">
                                <td colSpan={visibleColumns.length} className="px-2 py-1.5 text-[12.5px] font-bold text-primary-strong">
                                  {group.key} <span className="font-normal text-muted">· {group.rows.length}</span>
                                </td>
                              </tr>
                            ) : null}
                            {group.rows.map((row) => (
                              <tr key={row.id} className="border-b border-line last:border-b-0 hover:bg-surface-2/40">
                                {visibleColumns.map((key) => (
                                  <td key={key} className="border-s border-line px-1.5 py-1 align-top first:border-s-0">
                                    {renderCell(row, key)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </Fragment>
                        ))}
                      </tbody>
                      {visibleColumns.some((key) => config.summaries[key]) ? (
                        <tfoot className="sticky bottom-0 bg-surface-2">
                          <tr>
                            {visibleColumns.map((key) => (
                              <td key={key} className="border-t border-s border-line px-2 py-1.5 text-[12.5px] font-semibold text-ink first:border-s-0">
                                {config.summaries[key] ? (
                                  <span className="block truncate">
                                    <span className="me-1 text-[12px] font-normal text-muted">{t(`baseSummary${config.summaries[key][0].toUpperCase()}${config.summaries[key].slice(1)}` as never)}</span>
                                    {summarize(key)}
                                  </span>
                                ) : null}
                              </td>
                            ))}
                          </tr>
                        </tfoot>
                      ) : null}
                    </table>
                  )
                ) : config.view === 'cards' ? (
                  rows.length === 0 ? (
                    <p className="p-6 text-center text-xs text-muted">{t('baseNoRows')}</p>
                  ) : (
                    <div className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
                      {rows.map((row) => (
                        <article key={row.id} className="flex flex-col rounded-xl border border-line bg-surface p-3 shadow-sm">
                          <div className="flex items-start gap-1.5">
                            <button
                              type="button"
                              onClick={() => openNote(row.id)}
                              className="min-w-0 flex-1 text-start text-[13px] font-bold leading-6 text-ink hover:text-primary-strong"
                            >
                              {row.title || t('untitled')}
                            </button>
                          </div>
                          <dl className="mt-2 space-y-1">
                            {visibleColumns
                              .filter((key) => key !== 'title')
                              .map((key) => (
                                <div key={key} className="flex items-start gap-2 text-[12.5px]">
                                  <dt className="w-20 shrink-0 truncate text-muted">{columnLabel(key, definitions, t)}</dt>
                                  <dd className="min-w-0 flex-1 break-words text-ink/90">
                                    {formatValueForKey(row, key, definitions, locale, calendar, t)}
                                  </dd>
                                </div>
                              ))}
                          </dl>
                        </article>
                      ))}
                    </div>
                  )
                ) : config.view === 'list' ? (
                  rows.length === 0 ? (
                    <p className="p-6 text-center text-xs text-muted">{t('baseNoRows')}</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {rows.map((row) => (
                        <li key={row.id}>
                          <button
                            type="button"
                            onClick={() => openNote(row.id)}
                            className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-start transition hover:bg-surface-2"
                          >
                            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                              {row.title || t('untitled')}
                            </span>
                            <span className="max-w-[40%] truncate text-[12.5px] text-muted">{row.folderPath.join(' / ')}</span>
                            <span className="text-[12.5px] text-muted">{formatDateOnly(row.updatedAt, locale, calendar)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : config.view === 'gallery' ? (
                  rows.length === 0 ? (
                    <p className="p-6 text-center text-xs text-muted">{t('baseNoRows')}</p>
                  ) : (
                    <div className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {rows.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => openNote(row.id)}
                          className="group overflow-hidden rounded-xl border border-line bg-surface text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                        >
                          <div className="flex h-28 items-center justify-center bg-gradient-to-br from-primary-soft via-surface-2 to-surface">
                            {row.coverUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={row.coverUrl} alt={row.title || t('untitled')} className="h-full w-full object-cover" loading="lazy" />
                            ) : (
                              <Images className="h-6 w-6 text-primary/50" aria-hidden />
                            )}
                          </div>
                          <div className="p-2.5">
                            <p className="truncate text-[13px] font-bold text-ink group-hover:text-primary-strong">{row.title || t('untitled')}</p>
                            <p className="mt-0.5 truncate text-[12.5px] text-muted">{row.folderPath.join(' / ')}</p>
                            {row.tags.length > 0 ? (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {row.tags.slice(0, 3).map((tag) => (
                                  <span key={tag.id} className="rounded-full px-1.5 py-0.5 text-[12px] font-medium" style={{ backgroundColor: `${tag.color}22`, color: tag.color }}>
                                    {tag.name}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </button>
                      ))}
                    </div>
                  )
                ) : config.view === 'board' ? (
                  rows.length === 0 ? (
                    <p className="p-6 text-center text-xs text-muted">{t('baseNoRows')}</p>
                  ) : (
                    <div className="flex gap-3 p-3">
                      {groupedRows.map((group) => (
                        <div key={group.key || '__all__'} className="flex w-64 shrink-0 flex-col rounded-xl bg-surface-2/50 p-2">
                          <div className="mb-2 flex items-center justify-between px-1">
                            <span className="truncate text-[12px] font-bold text-ink">{group.key || t('baseGroupNone')}</span>
                            <span className="rounded-full bg-surface px-1.5 py-0.5 text-[12px] text-muted">{group.rows.length}</span>
                          </div>
                          <div className="space-y-2">
                            {group.rows.map((row) => (
                              <button
                                key={row.id}
                                type="button"
                                onClick={() => openNote(row.id)}
                                className="block w-full rounded-lg border border-line bg-surface p-2.5 text-start shadow-sm transition hover:border-primary/40 hover:shadow"
                              >
                                <p className="line-clamp-2 text-[12px] font-semibold leading-5 text-ink">{row.title || t('untitled')}</p>
                                <p className="mt-1 truncate text-[12px] text-muted">{row.folderPath.join(' / ')}</p>
                                {row.tags.length > 0 ? (
                                  <div className="mt-1.5 flex flex-wrap gap-1">
                                    {row.tags.slice(0, 2).map((tag) => (
                                      <span key={tag.id} className="rounded-full px-1.5 py-0.5 text-[12px] font-medium" style={{ backgroundColor: `${tag.color}22`, color: tag.color }}>
                                        {tag.name}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : calendarCells ? (
                  <div className="p-3">
                    <div className="mb-2 flex items-center gap-2">
                      <div className="segmented" role="group">
                        <button
                          type="button"
                          aria-label={t('calendarPrev')}
                          onClick={() => setCalendarView((view) => shiftCalendarView(view, -1))}
                        >
                          <Chevron className="h-3.5 w-3.5" aria-hidden />
                        </button>
                        <button type="button" onClick={() => setCalendarView(todayView(calendar))}>
                          {t('calendarToday')}
                        </button>
                        <button
                          type="button"
                          aria-label={t('calendarNext')}
                          onClick={() => setCalendarView((view) => shiftCalendarView(view, 1))}
                        >
                          <Chevron className="h-3.5 w-3.5 rotate-180" aria-hidden />
                        </button>
                      </div>
                      <span className="text-sm font-bold text-ink">{calendarCells.month.label}</span>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {calendarCells.month.weekdayLabels.map((label, index) => (
                        <div key={`${label}-${index}`} className="px-1 py-1 text-center text-[12px] font-semibold text-muted">
                          {label}
                        </div>
                      ))}
                      {calendarCells.month.cells.map((cell) => {
                        const dayRows = calendarCells.byDate.get(cell.date) ?? [];
                        return (
                          <div
                            key={cell.date}
                            className={`min-h-[74px] rounded-lg border p-1 ${
                              cell.inMonth ? 'border-line bg-surface' : 'border-transparent bg-surface-2/40'
                            } ${cell.isToday ? 'border-primary/50 ring-1 ring-primary/25' : ''}`}
                          >
                            <div
                              className={`mb-0.5 text-[12px] font-semibold ${
                                cell.inMonth ? 'text-ink/80' : 'text-muted/50'
                              }`}
                              dir="ltr"
                            >
                              <span className="float-start">{cell.day}</span>
                            </div>
                            <div className="clear-both space-y-0.5">
                              {dayRows.slice(0, 3).map((row) => (
                                <button
                                  key={row.id}
                                  type="button"
                                  onClick={() => openNote(row.id)}
                                  title={row.title}
                                  className="block w-full truncate rounded bg-primary-soft px-1 py-0.5 text-start text-[12px] font-medium text-primary-strong hover:bg-primary/20"
                                >
                                  {row.title || t('untitled')}
                                </button>
                              ))}
                              {dayRows.length > 3 ? (
                                <span className="block px-1 text-[12px] text-muted">+{dayRows.length - 3}</span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              <p className="mt-1.5 shrink-0 text-[12px] text-muted">{t('baseEditHint')}</p>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------ inline editors ----------------------------- */

function TitleCell({
  row,
  onPatch,
  onCommitted,
}: {
  row: BaseRowDTO;
  onPatch: (noteId: string, patch: Partial<BaseRowDTO>) => void;
  onCommitted: () => void;
}) {
  const { t, locale } = useI18n();
  const [value, setValue] = useState(row.title);
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(row.title), [row.title]);
  const commit = async () => {
    const next = value.trim();
    if (!next || next === row.title) {
      if (value !== row.title) setValue(row.title);
      return;
    }
    setSaving(true);
    try {
      const result = await apiFetch<{ note: { title: string; version: number; updatedAt: string } }>(
        `/api/negar/notes/${row.id}/title`,
        { method: 'PATCH', body: { title: next, baseVersion: row.version } },
      );
      onPatch(row.id, { title: result.note.title, version: result.note.version, updatedAt: result.note.updatedAt });
      onCommitted();
    } catch (error) {
      setValue(row.title);
      toast.error(errorMessage(error, locale));
    } finally {
      setSaving(false);
    }
  };
  return (
    <input
      value={value}
      aria-label={t('baseTitleColumn')}
      disabled={saving}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          setValue(row.title);
        }
      }}
      className="w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-[12px] font-medium text-ink hover:border-line focus:border-primary focus:bg-surface focus:outline-none disabled:opacity-60"
    />
  );
}

function TagsCell({
  row,
  tags,
  onPatch,
  onCommitted,
}: {
  row: BaseRowDTO;
  tags: TagDTO[];
  onPatch: (noteId: string, patch: Partial<BaseRowDTO>) => void;
  onCommitted: () => void;
}) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const assigned = new Set(row.tags.map((tag) => tag.id));
  const available = tags.filter((tag) => !assigned.has(tag.id));
  const save = async (tagIds: string[]) => {
    setBusy(true);
    try {
      const result = await apiFetch<{ tags: TagDTO[] }>(`/api/negar/notes/${row.id}/tags`, {
        method: 'PUT',
        body: { tagIds },
      });
      onPatch(row.id, { tags: result.tags });
      onCommitted();
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-1 px-0.5">
      {row.tags.map((tag) => (
        <span
          key={tag.id}
          className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[12px] font-medium"
          style={{ backgroundColor: `${tag.color}22`, color: tag.color }}
        >
          {tag.name}
          <button
            type="button"
            aria-label={`${t('baseRemove')} ${tag.name}`}
            disabled={busy}
            onClick={() => void save(row.tags.filter((item) => item.id !== tag.id).map((item) => item.id))}
            className="rounded-full hover:bg-black/10 disabled:opacity-40"
          >
            <X className="h-2.5 w-2.5" aria-hidden />
          </button>
        </span>
      ))}
      {available.length > 0 ? (
        <select
          aria-label={t('baseSelect')}
          disabled={busy}
          value=""
          onChange={(event) => {
            if (event.target.value) void save([...row.tags.map((item) => item.id), event.target.value]);
          }}
          className="max-w-[72px] rounded-full border border-dashed border-line bg-transparent px-1 py-0.5 text-[12px] text-muted outline-none hover:border-primary focus:border-primary"
        >
          <option value="">+</option>
          {available.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

function PropertyCell({
  row,
  definition,
  locale,
  calendar,
  onPatch,
  onCommitted,
}: {
  row: BaseRowDTO;
  definition: PropertyDefinitionDTO;
  locale: 'fa' | 'en';
  calendar: 'jalali' | 'gregorian';
  onPatch: (noteId: string, patch: Partial<BaseRowDTO>) => void;
  onCommitted: () => void;
}) {
  const { t } = useI18n();
  const raw = row.properties[definition.id];
  const assigned = Object.prototype.hasOwnProperty.call(row.properties, definition.id);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [busyText, setBusyText] = useState('');

  useEffect(() => {
    if (definition.type === 'text' || definition.type === 'url') {
      setDraft(typeof raw === 'string' ? raw : '');
    } else if (definition.type === 'number') {
      setDraft(raw === null || raw === undefined ? '' : String(raw));
    } else if (definition.type === 'date') {
      setDraft(typeof raw === 'string' ? raw.slice(0, 10) : '');
    }
  }, [definition.type, raw]);

  const save = async (value: unknown) => {
    if (busy) return;
    setBusy(true);
    try {
      if (!assigned) {
        await apiFetch(`/api/negar/notes/${row.id}/properties`, {
          method: 'POST',
          body: { definitionId: definition.id },
        });
      }
      const result = await apiFetch<{ property: { value: unknown } }>(
        `/api/negar/notes/${row.id}/properties?definitionId=${definition.id}`,
        { method: 'PUT', body: { value } },
      );
      onPatch(row.id, { properties: { ...row.properties, [definition.id]: result.property.value } });
      onCommitted();
    } catch (error) {
      toast.error(errorMessage(error, locale));
      if (definition.type === 'text' || definition.type === 'url') {
        setDraft(typeof raw === 'string' ? raw : '');
      }
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-[12px] text-ink hover:border-line focus:border-primary focus:bg-surface focus:outline-none disabled:opacity-60';

  if (definition.type === 'checkbox') {
    return (
      <input
        type="checkbox"
        aria-label={definition.name}
        disabled={busy}
        checked={Boolean(raw)}
        onChange={(event) => void save(event.target.checked)}
        className="ms-1 mt-1.5 h-3.5 w-3.5 accent-[var(--primary)]"
      />
    );
  }

  if (definition.type === 'select') {
    const current = typeof raw === 'string' ? raw : '';
    const invalid = current !== '' && !definition.options.includes(current);
    return (
      <select
        aria-label={definition.name}
        disabled={busy}
        value={current}
        onChange={(event) => void save(event.target.value || null)}
        className="w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-[12px] text-ink hover:border-line focus:border-primary focus:bg-surface focus:outline-none disabled:opacity-60"
      >
        <option value="">—</option>
        {invalid ? <option value={current}>{current}</option> : null}
        {definition.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }

  if (definition.type === 'multiselect') {
    const values = Array.isArray(raw) ? raw.map(String) : [];
    const remaining = definition.options.filter((option) => !values.includes(option));
    return (
      <div className="flex flex-wrap items-center gap-1 px-0.5">
        {values.map((value) => (
          <span key={value} className="inline-flex items-center gap-0.5 rounded-full bg-surface-2 px-1.5 py-0.5 text-[12px] text-ink">
            {value}
            <button
              type="button"
              aria-label={`${t('baseRemove')} ${value}`}
              disabled={busy}
              onClick={() => void save(values.filter((item) => item !== value))}
              className="rounded-full hover:bg-black/10 disabled:opacity-40"
            >
              <X className="h-2.5 w-2.5" aria-hidden />
            </button>
          </span>
        ))}
        {remaining.length > 0 ? (
          <select
            aria-label={definition.name}
            disabled={busy}
            value=""
            onChange={(event) => {
              if (event.target.value) void save([...values, event.target.value]);
            }}
            className="max-w-[72px] rounded-full border border-dashed border-line bg-transparent px-1 py-0.5 text-[12px] text-muted outline-none hover:border-primary focus:border-primary"
          >
            <option value="">+</option>
            {remaining.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        ) : null}
      </div>
    );
  }

  if (definition.type === 'date') {
    const stored = typeof raw === 'string' ? raw.slice(0, 10) : '';
    return (
      <div className="flex items-center gap-1">
        <input
          type="date"
          dir="ltr"
          aria-label={definition.name}
          disabled={busy}
          value={stored}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            void save(next || null);
          }}
          className={inputClass}
        />
        {stored ? (
          <span className="hidden shrink-0 text-[12px] text-muted lg:inline">
            {formatStoredDate(stored, locale, calendar)}
          </span>
        ) : null}
      </div>
    );
  }

  if (definition.type === 'number') {
    return (
      <input
        type="number"
        dir="ltr"
        aria-label={definition.name}
        disabled={busy}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const next = draft.trim();
          const previous = raw === null || raw === undefined ? '' : String(raw);
          if (next === previous) return;
          if (next === '') void save(null);
          else if (Number.isFinite(Number(next))) void save(Number(next));
          else {
            setDraft(previous);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setDraft(raw === null || raw === undefined ? '' : String(raw));
        }}
        className={inputClass}
      />
    );
  }

  // text / url
  return (
    <input
      type="text"
      aria-label={definition.name}
      disabled={busy}
      dir={definition.type === 'url' ? 'ltr' : 'auto'}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = draft.trim();
        const previous = typeof raw === 'string' ? raw : '';
        if (next === previous) return;
        void save(next === '' ? null : next);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setDraft(typeof raw === 'string' ? raw : '');
      }}
      onFocus={() => setBusyText('')}
      placeholder={busyText || undefined}
      className={inputClass}
    />
  );
}

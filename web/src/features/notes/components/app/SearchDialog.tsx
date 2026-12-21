'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Search, Trash2, X } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { NoteIcon } from '@/features/notes/components/ui/NoteIcon';
import { Button, inputClass, selectClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { cn } from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import { useUiStore } from '@/features/notes/stores/ui-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { NoteSearchResultDTO, SavedSearchDTO, SearchParamsDTO } from '@/features/notes/lib/types';

const DEFAULT_PARAMS: SearchParamsDTO = {
  q: '',
  folderId: null,
  includeSubfolders: true,
  tagId: null,
  favorite: false,
  hasAttachment: false,
  updatedFrom: undefined,
  updatedTo: undefined,
  sort: 'relevance',
  limit: 60,
};

interface SearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function toQuery(params: SearchParamsDTO): string {
  const sp = new URLSearchParams();
  if (params.q.trim()) sp.set('q', params.q.trim());
  if (params.folderId) sp.set('folderId', params.folderId);
  if (params.includeSubfolders === false) sp.set('includeSubfolders', 'false');
  if (params.tagId) sp.set('tagId', params.tagId);
  if (params.favorite) sp.set('favorite', 'true');
  if (params.hasAttachment) sp.set('hasAttachment', 'true');
  if (params.updatedFrom) sp.set('updatedFrom', params.updatedFrom);
  if (params.updatedTo) sp.set('updatedTo', params.updatedTo);
  if (params.sort && params.sort !== 'relevance') sp.set('sort', params.sort);
  sp.set('limit', String(params.limit || 60));
  return sp.toString();
}

export function SearchDialog({ open, onOpenChange }: SearchDialogProps) {
  const { t, locale } = useI18n();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const folders = snapshot?.folders ?? [];
  const tags = snapshot?.tags ?? [];
  const [params, setParams] = useState<SearchParamsDTO>(DEFAULT_PARAMS);
  const [results, setResults] = useState<NoteSearchResultDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [saved, setSaved] = useState<SavedSearchDTO[]>([]);
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);
  const requestRef = useRef(0);

  const activeQuery = toQuery(params);
  const hasFilter =
    params.q.trim().length > 0 ||
    Boolean(params.folderId) ||
    Boolean(params.tagId) ||
    Boolean(params.favorite) ||
    Boolean(params.hasAttachment) ||
    Boolean(params.updatedFrom) ||
    Boolean(params.updatedTo);

  const loadSaved = useCallback(async () => {
    try {
      const { searches } = await apiFetch<{ searches: SavedSearchDTO[] }>('/api/negar/saved-searches');
      setSaved(searches);
    } catch {
      // Saved searches are non-critical.
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setParams(DEFAULT_PARAMS);
    setSaveName('');
    void loadSaved();
  }, [open, loadSaved]);

  useEffect(() => {
    if (!open) return;
    if (!hasFilter) {
      setResults([]);
      setSearched(false);
      setLoading(false);
      return;
    }
    const requestId = ++requestRef.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      apiFetch<{ notes: NoteSearchResultDTO[] }>(`/api/negar/search?${activeQuery}`)
        .then(({ notes }) => {
          if (requestId !== requestRef.current) return;
          setResults(notes);
          setSearched(true);
          setLoading(false);
        })
        .catch(() => {
          if (requestId !== requestRef.current) return;
          setResults([]);
          setSearched(true);
          setLoading(false);
        });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeQuery, hasFilter, open]);

  const update = (patch: Partial<SearchParamsDTO>) => setParams((current) => ({ ...current, ...patch }));

  const openResult = (noteId: string) => {
    useUiStore.getState().openNote(noteId);
    useUiStore.getState().setMobilePanel('none');
    onOpenChange(false);
  };

  const saveCurrent = async () => {
    const name = saveName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      const { search } = await apiFetch<{ search: SavedSearchDTO }>('/api/negar/saved-searches', {
        method: 'POST',
        body: { name, params },
      });
      setSaved((list) => [...list.filter((item) => item.id !== search.id), search].sort((a, b) => a.name.localeCompare(b.name, 'fa')));
      setSaveName('');
      toast.success(t('searchSaveSuccess'));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setSaving(false);
    }
  };

  const deleteSaved = async (id: string) => {
    try {
      await apiFetch(`/api/negar/saved-searches/${id}`, { method: 'DELETE' });
      setSaved((list) => list.filter((item) => item.id !== id));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    }
  };

  const folderOptions = useMemo(() => folders, [folders]);

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t('searchTitle')} headerIcon={<Search className="h-4.5 w-4.5" />} size="xl">
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            autoFocus
            value={params.q}
            onChange={(event) => update({ q: event.target.value })}
            placeholder={t('searchPlaceholder')}
            className={cn(inputClass, 'h-11 ps-9 text-sm')}
          />
          {params.q ? (
            <button
              type="button"
              onClick={() => update({ q: '' })}
              className="absolute end-3 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ink"
              aria-label={t('clear')}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-[12.5px] font-medium text-muted">
            {t('searchFolder')}
            <select
              value={params.folderId ?? ''}
              onChange={(event) => update({ folderId: event.target.value || null })}
              className={cn(selectClass, 'mt-1 h-8.5 text-xs')}
            >
              <option value="">{t('searchAllFolders')}</option>
              {folderOptions.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[12.5px] font-medium text-muted">
            {t('searchTag')}
            <select
              value={params.tagId ?? ''}
              onChange={(event) => update({ tagId: event.target.value || null })}
              className={cn(selectClass, 'mt-1 h-8.5 text-xs')}
            >
              <option value="">{t('searchAllTags')}</option>
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[12.5px] font-medium text-muted">
            {t('searchSort')}
            <select
              value={params.sort}
              onChange={(event) => update({ sort: event.target.value as SearchParamsDTO['sort'] })}
              className={cn(selectClass, 'mt-1 h-8.5 text-xs')}
            >
              <option value="relevance">{t('searchSortRelevance')}</option>
              <option value="updatedDesc">{t('searchSortUpdatedDesc')}</option>
              <option value="updatedAsc">{t('searchSortUpdatedAsc')}</option>
              <option value="titleAsc">{t('searchSortTitle')}</option>
            </select>
          </label>
          <div className="flex flex-col justify-end gap-1.5 pb-0.5">
            <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-ink">
              <input
                type="checkbox"
                checked={Boolean(params.favorite)}
                onChange={(event) => update({ favorite: event.target.checked })}
                className="h-3.5 w-3.5 accent-[var(--color-primary,#0f766e)]"
              />
              {t('searchFavoritesOnly')}
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-ink">
              <input
                type="checkbox"
                checked={Boolean(params.hasAttachment)}
                onChange={(event) => update({ hasAttachment: event.target.checked })}
                className="h-3.5 w-3.5 accent-[var(--color-primary,#0f766e)]"
              />
              {t('searchHasAttachment')}
            </label>
            {params.folderId ? (
              <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-ink">
                <input
                  type="checkbox"
                  checked={params.includeSubfolders}
                  onChange={(event) => update({ includeSubfolders: event.target.checked })}
                  className="h-3.5 w-3.5 accent-[var(--color-primary,#0f766e)]"
                />
                {t('searchIncludeSubfolders')}
              </label>
            ) : null}
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-[12.5px] font-medium text-muted">
            {t('searchUpdatedFrom')}
            <input
              type="date"
              value={params.updatedFrom ?? ''}
              onChange={(event) => update({ updatedFrom: event.target.value || undefined })}
              className={cn(inputClass, 'mt-1 h-8.5 text-xs')}
            />
          </label>
          <label className="block text-[12.5px] font-medium text-muted">
            {t('searchUpdatedTo')}
            <input
              type="date"
              value={params.updatedTo ?? ''}
              onChange={(event) => update({ updatedTo: event.target.value || undefined })}
              className={cn(inputClass, 'mt-1 h-8.5 text-xs')}
            />
          </label>
          <div className="flex items-end">
            <Button variant="ghost" size="sm" onClick={() => setParams(DEFAULT_PARAMS)}>
              {t('searchReset')}
            </Button>
          </div>
          <div className="flex items-end gap-1.5">
            <input
              value={saveName}
              onChange={(event) => setSaveName(event.target.value)}
              placeholder={t('searchSavedNamePlaceholder')}
              className={cn(inputClass, 'h-8.5 text-xs')}
            />
            <Button variant="secondary" size="sm" onClick={() => void saveCurrent()} loading={saving} disabled={!saveName.trim()}>
              <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
              {t('searchSave')}
            </Button>
          </div>
        </div>

        {saved.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-surface-2/40 px-2.5 py-2">
            <span className="text-[12px] font-semibold uppercase tracking-wide text-muted">{t('searchSaved')}</span>
            {saved.map((item) => (
              <span key={item.id} className="flex items-center overflow-hidden rounded-full border border-line bg-surface text-[12.5px]">
                <button
                  type="button"
                  onClick={() => {
                    setParams({ ...DEFAULT_PARAMS, ...item.params });
                    setSaveName(item.name);
                  }}
                  className="px-2.5 py-1 font-medium text-ink hover:bg-primary-soft"
                >
                  {item.name}
                </button>
                <button
                  type="button"
                  onClick={() => void deleteSaved(item.id)}
                  aria-label={`${t('searchDeleteSaved')}: ${item.name}`}
                  className="flex h-6 w-6 items-center justify-center text-muted hover:bg-danger-soft hover:text-danger"
                >
                  <Trash2 className="h-3 w-3" aria-hidden />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <div className="scrollbar-thin max-h-[46vh] min-h-[140px] overflow-y-auto rounded-xl border border-line">
          {!hasFilter && !searched ? (
            <p className="px-4 py-10 text-center text-xs text-muted">{t('searchStartHint')}</p>
          ) : loading && results.length === 0 ? (
            <p className="px-4 py-10 text-center text-xs text-muted">{t('loading')}</p>
          ) : searched && results.length === 0 ? (
            <p className="px-4 py-10 text-center text-xs text-muted">{t('searchNoResults')}</p>
          ) : (
            <ul className="divide-y divide-line/70">
              {results.map((result) => (
                <li key={result.id}>
                  <button
                    type="button"
                    onClick={() => openResult(result.id)}
                    className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-start transition hover:bg-surface-2"
                  >
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                      {result.icon ? (
                        <NoteIcon icon={result.icon} size="sm" />
                      ) : (
                        <span className="text-base leading-none">{result.favorite ? '⭐' : '📄'}</span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink">{result.title || t('untitled')}</span>
                      {result.snippet ? (
                        <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-5 text-muted">{result.snippet}</span>
                      ) : null}
                      <span className="mt-1 flex flex-wrap items-center gap-1 text-[12px] text-muted">
                        <span className="truncate">{result.folderPath.join(' / ')}</span>
                        {result.matches?.map((match) => (
                          <span key={match} className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[11px] font-medium text-primary-strong">
                            {t(`searchMatch${match.charAt(0).toUpperCase()}${match.slice(1)}` as Parameters<typeof t>[0])}
                          </span>
                        ))}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="text-end text-[12px] text-muted">
          {loading ? t('loading') : searched ? t('searchResultsCount', { count: results.length }) : ''}
        </p>
      </div>
    </Modal>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileText, Folder, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button } from '@/features/notes/components/ui/Button';
import { ConfirmDialog } from '@/features/notes/components/ui/ConfirmDialog';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useCanWriteNotes } from '@/features/notes/hooks/use-notes-permissions';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { formatDateTime } from '@/features/notes/lib/calendar';
import { toast } from '@/features/notes/stores/toast-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { TrashItemDTO } from '@/features/notes/lib/types';

interface TrashDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function TrashDialog({ open, onOpenChange }: TrashDialogProps) {
  const { t, locale, calendar } = useI18n();
  const refresh = useWorkspaceStore((state) => state.refresh);
  const canWrite = useCanWriteNotes();

  const [items, setItems] = useState<TrashItemDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TrashItemDTO | null>(null);
  const [emptyConfirm, setEmptyConfirm] = useState(false);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { items: list } = await apiFetch<{ items: TrashItemDTO[] }>('/api/negar/trash');
      setItems(list);
    } catch (err) {
      setError(errorMessage(err, locale));
    } finally {
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    if (open) {
      setDeleteTarget(null);
      setEmptyConfirm(false);
      setActionId(null);
      void loadItems();
    }
  }, [open, loadItems]);

  const restore = async (item: TrashItemDTO) => {
    if (actionId || !canWrite) return;
    setActionId(item.id);
    try {
      await apiFetch(`/api/negar/trash/${item.id}`, { method: 'POST' });
      await refresh();
      await loadItems();
      toast.success(t('trashRestoredToast'));
    } catch (err) {
      toast.error(errorMessage(err, locale));
    } finally {
      setActionId(null);
    }
  };

  const deleteForever = async () => {
    if (!deleteTarget) return;
    await apiFetch(`/api/negar/trash/${deleteTarget.id}`, { method: 'DELETE' });
    setDeleteTarget(null);
    await refresh();
    await loadItems();
    toast.success(t('trashDeletedToast'));
  };

  const emptyAll = async () => {
    const { deleted } = await apiFetch<{ deleted: number }>('/api/negar/trash', { method: 'DELETE' });
    setEmptyConfirm(false);
    await refresh();
    await loadItems();
    toast.success(t('trashEmptyToast', { count: deleted }));
  };

  return (
    <>
      <Modal
        open={open}
        onOpenChange={(next) => {
          if (!actionId) onOpenChange(next);
        }}
        title={t('trashTitle')}
        description={t('trashDescription')}
        size="lg"
        headerIcon={<Trash2 className="h-4.5 w-4.5" aria-hidden />}
        footer={
          <>
            {canWrite ? (
              <Button
                variant="ghost"
                className="me-auto text-danger hover:bg-danger-soft"
                onClick={() => setEmptyConfirm(true)}
                disabled={items.length === 0 || loading || Boolean(actionId)}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                {t('trashEmptyButton')}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={Boolean(actionId)}>
              {t('close')}
            </Button>
          </>
        }
      >
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {t('loading')}
          </div>
        ) : null}

        {error ? (
          <div className="banner-danger rounded-xl px-3 py-3 text-center text-xs">
            <p>{error}</p>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => void loadItems()}>
              {t('retry')}
            </Button>
          </div>
        ) : null}

        {!loading && !error && items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface-2/40 px-6 py-12 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-muted shadow-sm">
              <Trash2 className="h-5 w-5" aria-hidden />
            </span>
            <p className="mt-3 text-sm font-semibold text-ink">{t('trashEmptyTitle')}</p>
            <p className="mt-1 text-xs leading-6 text-muted">{t('trashEmptyBody')}</p>
          </div>
        ) : null}

        <div className="space-y-1.5">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 transition hover:bg-surface-2/40 sm:flex-nowrap"
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  item.itemType === 'folder' ? 'bg-primary-soft text-primary' : 'bg-surface-2 text-muted'
                }`}
              >
                {item.itemType === 'folder' ? (
                  <Folder className="h-4 w-4" aria-hidden />
                ) : (
                  <FileText className="h-4 w-4" aria-hidden />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{item.name || t('untitled')}</p>
                <p className="mt-0.5 text-[12px] text-muted">
                  {item.itemType === 'folder' ? t('trashTypeFolder') : t('trashTypeNote')} ·{' '}
                  {formatDateTime(item.deletedAt, locale, calendar)}
                </p>
              </div>
              {canWrite ? <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => void restore(item)}
                  loading={actionId === item.id}
                  disabled={Boolean(actionId) && actionId !== item.id}
                >
                  {actionId === item.id ? null : <RotateCcw className="h-3.5 w-3.5" aria-hidden />}
                  {t('trashRestore')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger hover:bg-danger-soft"
                  onClick={() => setDeleteTarget(item)}
                  disabled={Boolean(actionId)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  {t('trashDeleteForever')}
                </Button>
              </div> : null}
            </div>
          ))}
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title={t('trashDeleteForeverTitle')}
        description={
          deleteTarget
            ? deleteTarget.itemType === 'folder'
              ? t('trashDeleteForeverBodyFolder', { name: deleteTarget.name })
              : t('trashDeleteForeverBodyNote', { name: deleteTarget.name })
            : ''
        }
        confirmLabel={t('trashDeleteForever')}
        onConfirm={deleteForever}
      />

      <ConfirmDialog
        open={emptyConfirm}
        onOpenChange={setEmptyConfirm}
        title={t('trashEmptyConfirmTitle')}
        description={t('trashEmptyConfirmBody')}
        confirmLabel={t('trashEmptyButton')}
        onConfirm={emptyAll}
      />
    </>
  );
}

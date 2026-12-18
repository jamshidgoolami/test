'use client';

import { useEffect, useState } from 'react';
import { Check, Pencil, Plus, Tags, Trash2, X } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, inputClass } from '@/features/notes/components/ui/Button';
import { ConfirmDialog } from '@/features/notes/components/ui/ConfirmDialog';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { toast } from '@/features/notes/stores/toast-store';
import { useNoteCacheStore } from '@/features/notes/stores/note-cache-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { TagDTO } from '@/features/notes/lib/types';

interface TagManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function TagManagerDialog({ open, onOpenChange }: TagManagerDialogProps) {
  const { t, locale } = useI18n();
  const tags = useWorkspaceStore((state) => state.snapshot?.tags);
  const refresh = useWorkspaceStore((state) => state.refresh);

  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TagDTO | null>(null);

  useEffect(() => {
    if (open) {
      setNewName('');
      setCreateError(null);
      setEditingId(null);
      setEditError(null);
      setDeleteTarget(null);
    }
  }, [open]);

  const tagList = tags ?? [];

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) {
      setCreateError(t('nameRequired'));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      await apiFetch('/api/negar/tags', { method: 'POST', body: { name } });
      await refresh();
      setNewName('');
      toast.success(t('tagsCreatedToast'));
    } catch (error) {
      setCreateError(errorMessage(error, locale));
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (tag: TagDTO) => {
    setEditingId(tag.id);
    setEditName(tag.name);
    setEditError(null);
  };

  const handleRename = async (tag: TagDTO) => {
    const name = editName.trim();
    if (!name) {
      setEditError(t('nameRequired'));
      return;
    }
    if (name === tag.name) {
      setEditingId(null);
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const { tag: updated } = await apiFetch<{ tag: TagDTO }>(`/api/negar/tags/${tag.id}`, {
        method: 'PATCH',
        body: { name },
      });
      useNoteCacheStore.setState((state) => {
        const details = { ...state.details };
        for (const [id, detail] of Object.entries(details)) {
          if (detail.tags.some((item) => item.id === updated.id)) {
            details[id] = {
              ...detail,
              tags: detail.tags.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
            };
          }
        }
        return { details };
      });
      await refresh();
      setEditingId(null);
      toast.success(t('tagsUpdatedToast'));
    } catch (error) {
      setEditError(errorMessage(error, locale));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await apiFetch(`/api/negar/tags/${deleteTarget.id}`, { method: 'DELETE' });
    const removedId = deleteTarget.id;
    useNoteCacheStore.setState((state) => {
      const details = { ...state.details };
      for (const [id, detail] of Object.entries(details)) {
        if (detail.tags.some((item) => item.id === removedId)) {
          details[id] = { ...detail, tags: detail.tags.filter((item) => item.id !== removedId) };
        }
      }
      return { details };
    });
    setDeleteTarget(null);
    await refresh();
    toast.success(t('tagsDeletedToast'));
  };

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title={t('tagsTitle')}
        description={t('tagsDescription')}
        size="md"
        headerIcon={<Tags className="h-4.5 w-4.5" aria-hidden />}
      >
        <div className="flex items-center gap-2">
          <input
            className={inputClass}
            value={newName}
            onChange={(event) => {
              setNewName(event.target.value);
              setCreateError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void handleCreate();
              }
            }}
            placeholder={t('tagsNewPlaceholder')}
            maxLength={40}
            aria-label={t('tagsNewPlaceholder')}
          />
          <Button variant="primary" onClick={() => void handleCreate()} loading={creating}>
            <Plus className="h-4 w-4" aria-hidden />
            {t('tagsAdd')}
          </Button>
        </div>
        {createError ? <p className="mt-2 text-xs leading-6 text-danger">{createError}</p> : null}

        <div className="mt-4 space-y-1.5">
          {tagList.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-surface-2/50 px-4 py-8 text-center text-[13px] text-muted">
              {t('tagsEmpty')}
            </p>
          ) : null}
          {tagList.map((tag) => {
            const editing = editingId === tag.id;
            return (
              <div
                key={tag.id}
                className="rounded-xl border border-line bg-surface px-3 py-2.5 transition hover:bg-surface-2/40"
              >
                {editing ? (
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: tag.color }}
                        aria-hidden
                      />
                      <input
                        className={`${inputClass} h-8.5`}
                        value={editName}
                        onChange={(event) => {
                          setEditName(event.target.value);
                          setEditError(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void handleRename(tag);
                          }
                          if (event.key === 'Escape') setEditingId(null);
                        }}
                        maxLength={40}
                        autoFocus
                        aria-label={t('tagsNamePlaceholder')}
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void handleRename(tag)}
                        loading={savingEdit}
                        aria-label={t('tagsRename')}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden />
                        {t('tagsRename')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setEditingId(null)}
                        aria-label={t('tagsCancelEdit')}
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </Button>
                    </div>
                    {editError ? <p className="mt-1.5 text-xs text-danger">{editError}</p> : null}
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: tag.color }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{tag.name}</span>
                    <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[12px] text-muted">
                      {t('tagsCountLabel', { count: tag.noteCount ?? 0 })}
                    </span>
                    <button
                      type="button"
                      onClick={() => startEdit(tag)}
                      aria-label={`${t('rename')}: ${tag.name}`}
                      title={t('rename')}
                      className="flex h-7.5 w-7.5 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(tag)}
                      aria-label={`${t('delete')}: ${tag.name}`}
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
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title={t('tagsDeleteTitle')}
        description={
          deleteTarget
            ? t('tagsDeleteBody', { name: deleteTarget.name, count: deleteTarget.noteCount ?? 0 })
            : ''
        }
        confirmLabel={t('delete')}
        onConfirm={handleDelete}
      />
    </>
  );
}

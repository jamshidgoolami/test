'use client';

import { useEffect, useMemo, useState } from 'react';
import { Folder, FolderInput, FolderRoot } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { toast } from '@/features/notes/stores/toast-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import { cn, isDescendantFolder } from '@/features/notes/lib/utils';

export interface MoveTarget {
  type: 'folder' | 'note';
  id: string;
  name: string;
  parentId: string | null;
}

interface MoveDialogProps {
  target: MoveTarget | null;
  onOpenChange: (open: boolean) => void;
}

interface FlatFolder {
  id: string;
  name: string;
  depth: number;
}

const ROOT = '__root__';

export function MoveDialog({ target, onOpenChange }: MoveDialogProps) {
  const { t, locale } = useI18n();
  const folders = useWorkspaceStore((state) => state.snapshot?.folders);
  const refresh = useWorkspaceStore((state) => state.refresh);
  const [destination, setDestination] = useState(ROOT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialDestination = target ? (target.parentId ?? ROOT) : ROOT;

  useEffect(() => {
    if (target) {
      setDestination(target.parentId ?? ROOT);
      setBusy(false);
      setError(null);
    }
  }, [target]);

  const destinations = useMemo<FlatFolder[]>(() => {
    if (!folders || !target) return [];
    const excluded = new Set<string>();
    if (target.type === 'folder') {
      excluded.add(target.id);
      for (const folder of folders) {
        if (isDescendantFolder(folders, target.id, folder.id)) excluded.add(folder.id);
      }
    }
    const childrenByParent = new Map<string | null, typeof folders>();
    for (const folder of folders) {
      if (excluded.has(folder.id)) continue;
      const list = childrenByParent.get(folder.parentId) ?? [];
      list.push(folder);
      childrenByParent.set(folder.parentId, list);
    }
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
    }
    const flat: FlatFolder[] = [];
    const walk = (parentId: string | null, depth: number) => {
      for (const folder of childrenByParent.get(parentId) ?? []) {
        flat.push({ id: folder.id, name: folder.name, depth });
        walk(folder.id, depth + 1);
      }
    };
    walk(null, 0);
    return flat;
  }, [folders, target]);

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      if (destination === ROOT) {
        await apiFetch<{ ok: true }>('/api/negar/move', {
          method: 'POST',
          body: { itemType: 'folder', itemId: target.id, mode: 'root' },
        });
      } else {
        await apiFetch<{ ok: true }>('/api/negar/move', {
          method: 'POST',
          body: { itemType: target.type, itemId: target.id, mode: 'inside', targetId: destination },
        });
      }
      await refresh();
      toast.success(t('movedToast'));
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const unchanged = destination === initialDestination;
  const noteWithoutFolders = target?.type === 'note' && destinations.length === 0;

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      title={t('moveDialogTitle')}
      description={t('moveDialogDescription')}
      size="sm"
      headerIcon={<FolderInput className="h-4.5 w-4.5" aria-hidden />}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            loading={busy}
            disabled={unchanged || noteWithoutFolders}
          >
            {t('move')}
          </Button>
        </>
      }
    >
      {target ? (
        <div>
          <p className="mb-2 text-xs text-muted">
            {target.type === 'folder' ? t('trashTypeFolder') : t('trashTypeNote')}:{' '}
            <span className="font-semibold text-ink">{target.name}</span>
          </p>
          <div className="scrollbar-thin max-h-72 space-y-1 overflow-y-auto rounded-xl border border-line bg-surface-2/40 p-1.5">
            {target.type === 'folder' ? (
              <button
                type="button"
                onClick={() => setDestination(ROOT)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-[13px] transition',
                  destination === ROOT
                    ? 'bg-primary-soft font-semibold text-primary-strong'
                    : 'text-ink hover:bg-surface',
                )}
              >
                <FolderRoot className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t('moveToRoot')}</span>
                {target.parentId === null ? (
                  <span className="text-[12px] text-muted">{t('infoLocation')}</span>
                ) : null}
              </button>
            ) : null}
            {destinations.map((folder) => {
              const selected = destination === folder.id;
              const isCurrent = target.parentId === folder.id;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => setDestination(folder.id)}
                  style={{ paddingInlineStart: `${folder.depth * 16 + 10}px` }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg pe-2.5 py-2 text-start text-[13px] transition',
                    selected
                      ? 'bg-primary-soft font-semibold text-primary-strong'
                      : 'text-ink hover:bg-surface',
                  )}
                >
                  <Folder className="h-4 w-4 shrink-0 text-primary/80" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                  {isCurrent ? <span className="text-[12px] text-muted">{t('infoLocation')}</span> : null}
                </button>
              );
            })}
            {destinations.length === 0 && target.type === 'note' ? (
              <p className="px-3 py-6 text-center text-xs leading-6 text-muted">{t('folderNotFound')}</p>
            ) : null}
          </div>
          {error ? (
            <p className="banner-danger mt-3 rounded-xl px-3 py-2 text-xs leading-6">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

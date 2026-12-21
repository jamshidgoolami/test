'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Database,
  Download,
  FileArchive,
  FileText,
  HardDriveDownload,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import '@/features/notes/notes.css';
import { Button, labelClass, selectClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { applySettingsToDocument } from '@/features/notes/lib/apply-settings';
import { toast } from '@/features/notes/stores/toast-store';
import { useWorkspaceStore } from '@/features/notes/stores/workspace-store';
import type { UserSettingsDTO, WorkspaceSnapshotDTO } from '@/features/notes/lib/types';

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

/**
 * Notes backup, restore, import and version-retention controls.
 * Shown in the main Settings page under the main backup section.
 */
export function NotesDataPanel() {
  const { t, locale, dir } = useI18n();
  const snapshot = useWorkspaceStore((state) => state.snapshot);
  const settings = snapshot?.settings ?? null;
  const folders = snapshot?.folders ?? [];

  const [loading, setLoading] = useState(!snapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'backup' | 'restore' | 'zip' | 'workspace' | 'import' | null>(null);
  const [importFolderId, setImportFolderId] = useState<string>('');
  const [pendingRestore, setPendingRestore] = useState<{ fileName: string; backup: Record<string, unknown> } | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPatchRef = useRef<Partial<UserSettingsDTO>>({});
  const savingRef = useRef(false);

  useEffect(() => {
    if (snapshot) {
      setLoading(false);
      return;
    }
    let active = true;
    apiFetch<WorkspaceSnapshotDTO>('/api/bootstrap')
      .then((loaded) => {
        if (!active) return;
        useWorkspaceStore.getState().hydrate(loaded);
        applySettingsToDocument(loaded.settings);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(errorMessage(err, locale));
        setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot]);

  const update = async (patch: Partial<UserSettingsDTO>) => {
    const current = useWorkspaceStore.getState().snapshot?.settings;
    if (!current) return;
    const optimistic = { ...current, ...patch };
    useWorkspaceStore.getState().setSettings(optimistic);
    applySettingsToDocument(optimistic);
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    if (savingRef.current) return;
    savingRef.current = true;
    try {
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
    }
  };

  const refreshAfterDataChange = async () => {
    try {
      await useWorkspaceStore.getState().refresh();
    } catch {
      // The panel still shows local state; a reload fixes the snapshot.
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

  if (loading) {
    return <p className="p-4 text-[12.5px] text-muted">{t('loading')}</p>;
  }
  if (loadError) {
    return <p className="p-4 text-[12.5px] text-danger">{loadError}</p>;
  }
  if (!settings) return null;

  return (
    <div className="ngr space-y-4" dir={dir}>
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
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { FilePlus2, LayoutTemplate, Plus, Save, Trash2 } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, inputClass } from '@/features/notes/components/ui/Button';
import { ConfirmDialog } from '@/features/notes/components/ui/ConfirmDialog';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { useNoteActions } from '@/features/notes/hooks/use-note-actions';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { cn } from '@/features/notes/lib/utils';
import { toast } from '@/features/notes/stores/toast-store';
import type { NoteTemplateDTO } from '@/features/notes/lib/types';

interface TemplatesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface Draft {
  id: string | null;
  name: string;
  description: string;
  markdown: string;
  isDailyDefault: boolean;
}

const EMPTY_DRAFT: Draft = { id: null, name: '', description: '', markdown: '', isDailyDefault: false };

export function TemplatesDialog({ open, onOpenChange }: TemplatesDialogProps) {
  const { t, locale } = useI18n();
  const { createNote } = useNoteActions();
  const [templates, setTemplates] = useState<NoteTemplateDTO[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<NoteTemplateDTO | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { templates: rows } = await apiFetch<{ templates: NoteTemplateDTO[] }>('/api/negar/templates');
      setTemplates(rows);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    if (!open) return;
    void load();
    setDraft(EMPTY_DRAFT);
  }, [open, load]);

  const selectTemplate = (template: NoteTemplateDTO) => {
    setDraft({
      id: template.id,
      name: template.name,
      description: template.description,
      markdown: template.contentMarkdown,
      isDailyDefault: template.isDailyDefault,
    });
  };

  const save = async () => {
    if (saving) return;
    const name = draft.name.trim() || t('templateDefaultName');
    setSaving(true);
    try {
      let saved: NoteTemplateDTO;
      if (draft.id) {
        const body: Record<string, unknown> = {
          name,
          description: draft.description,
          isDailyDefault: draft.isDailyDefault,
        };
        if (draft.markdown !== (templates.find((item) => item.id === draft.id)?.contentMarkdown ?? '')) {
          const { markdownToImportPayload } = await import('@/features/notes/lib/import-client');
          const payload = markdownToImportPayload(draft.markdown);
          body.contentJson = payload.contentJson;
          body.contentHtml = payload.contentHtml;
        }
        const result = await apiFetch<{ template: NoteTemplateDTO }>(`/api/negar/templates/${draft.id}`, {
          method: 'PATCH',
          body,
        });
        saved = result.template;
      } else {
        const { markdownToImportPayload } = await import('@/features/notes/lib/import-client');
        const payload = markdownToImportPayload(draft.markdown);
        const result = await apiFetch<{ template: NoteTemplateDTO }>('/api/negar/templates', {
          method: 'POST',
          body: {
            name,
            description: draft.description,
            contentJson: payload.contentJson,
            contentHtml: payload.contentHtml,
            isDailyDefault: draft.isDailyDefault,
          },
        });
        saved = result.template;
      }
      await load();
      selectTemplate(saved);
      toast.success(t('templateSavedToast'));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      await apiFetch(`/api/negar/templates/${deleting.id}`, { method: 'DELETE' });
      setDeleting(null);
      setDraft(EMPTY_DRAFT);
      await load();
      toast.success(t('templateDeletedToast'));
    } catch (error) {
      toast.error(errorMessage(error, locale));
    }
  };

  const instantiate = async (template: NoteTemplateDTO) => {
    if (creating) return;
    setCreating(true);
    try {
      await createNote(null, { templateId: template.id });
      toast.success(t('templateCreatedToast'));
      onOpenChange(false);
    } catch (error) {
      toast.error(errorMessage(error, locale));
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title={t('templatesTitle')}
        description={t('templatesDescription')}
        headerIcon={<LayoutTemplate className="h-4.5 w-4.5" />}
        size="xl"
      >
        <div className="grid gap-4 md:grid-cols-[240px_1fr]">
          <div className="space-y-2">
            <Button variant="primary" size="sm" className="w-full" onClick={() => setDraft(EMPTY_DRAFT)}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              {t('templateNew')}
            </Button>
            <div className="scrollbar-thin max-h-[52vh] space-y-1 overflow-y-auto rounded-xl border border-line p-1.5">
              {loading ? (
                <p className="px-2 py-6 text-center text-xs text-muted">{t('loading')}</p>
              ) : templates.length === 0 ? (
                <div className="px-3 py-6 text-center">
                  <p className="text-xs font-semibold text-ink">{t('templateEmptyTitle')}</p>
                  <p className="mt-1 text-[12.5px] leading-5 text-muted">{t('templateEmptyBody')}</p>
                </div>
              ) : (
                templates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => selectTemplate(template)}
                    className={cn(
                      'w-full rounded-lg px-2.5 py-2 text-start transition',
                      draft.id === template.id ? 'bg-primary-soft text-primary-strong' : 'hover:bg-surface-2',
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{template.name}</span>
                      {template.isDailyDefault ? (
                        <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-bold text-white">
                          {t('templateDailyDefaultBadge')}
                        </span>
                      ) : null}
                    </span>
                    {template.description ? (
                      <span className="mt-0.5 line-clamp-2 block text-[12px] leading-4 text-muted">{template.description}</span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-[12.5px] font-medium text-muted">
                {t('templateNamePlaceholder')}
                <input
                  value={draft.name}
                  onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                  placeholder={t('templateNamePlaceholder')}
                  className={cn(inputClass, 'mt-1 text-sm')}
                />
              </label>
              <label className="block text-[12.5px] font-medium text-muted">
                {t('templateDescriptionPlaceholder')}
                <input
                  value={draft.description}
                  onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
                  placeholder={t('templateDescriptionPlaceholder')}
                  className={cn(inputClass, 'mt-1 text-sm')}
                />
              </label>
            </div>
            <label className="block text-[12.5px] font-medium text-muted">
              {t('templateContentLabel')}
              <textarea
                value={draft.markdown}
                onChange={(event) => setDraft((current) => ({ ...current, markdown: event.target.value }))}
                placeholder={t('templateContentPlaceholder')}
                rows={11}
                dir="auto"
                className="mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs leading-6 text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
              <input
                type="checkbox"
                checked={draft.isDailyDefault}
                onChange={(event) => setDraft((current) => ({ ...current, isDailyDefault: event.target.checked }))}
                className="h-3.5 w-3.5 accent-[var(--color-primary,#0f766e)]"
              />
              {t('templateDailyDefault')}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" onClick={() => void save()} loading={saving}>
                <Save className="h-3.5 w-3.5" aria-hidden />
                {t('templateSave')}
              </Button>
              {draft.id ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={creating}
                    onClick={() => {
                      const template = templates.find((item) => item.id === draft.id);
                      if (template) void instantiate(template);
                    }}
                  >
                    <FilePlus2 className="h-3.5 w-3.5" aria-hidden />
                    {t('templateCreateNote')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-danger hover:bg-danger-soft"
                    onClick={() => {
                      const template = templates.find((item) => item.id === draft.id);
                      if (template) setDeleting(template);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    {t('delete')}
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title={t('templateDeleteTitle')}
        description={t('templateDeleteBody', { name: deleting?.name ?? '' })}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        onConfirm={remove}
      />
    </>
  );
}

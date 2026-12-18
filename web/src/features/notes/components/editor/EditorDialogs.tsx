'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { FileSearch, FileText, FolderOpen, ImagePlus, Link2, Search, Upload } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, inputClass, labelClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { apiFetch, errorMessage } from '@/features/notes/lib/api-client';
import { toast } from '@/features/notes/stores/toast-store';
import type { AttachmentDTO, NoteSearchResultDTO } from '@/features/notes/lib/types';
import { cn } from '@/features/notes/lib/utils';

/* -------------------------------------------------------------------------- */
/*                                Link dialog                                 */
/* -------------------------------------------------------------------------- */

interface LinkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editor: Editor | null;
}

export function LinkDialog({ open, onOpenChange, editor }: LinkDialogProps) {
  const { t } = useI18n();
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hadLink, setHadLink] = useState(false);

  useEffect(() => {
    if (!open || !editor) return;
    const attrs = editor.getAttributes('link');
    const selection = editor.state.selection;
    const selected = selection.empty ? '' : editor.state.doc.textBetween(selection.from, selection.to, ' ');
    setUrl(typeof attrs.href === 'string' ? attrs.href : '');
    setText(selected);
    setHadLink(Boolean(attrs.href) || editor.isActive('link'));
    setError(null);
  }, [open, editor]);

  const apply = () => {
    if (!editor) return;
    let normalized = url.trim();
    if (!normalized) {
      setError(t('linkInvalidUrl'));
      return;
    }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) normalized = `https://${normalized}`;
    try {
      const parsed = new URL(normalized);
      if (!['http:', 'https:', 'mailto:', 'tel:'].includes(parsed.protocol)) throw new Error('protocol');
    } catch {
      setError(t('linkInvalidUrl'));
      return;
    }

    const { from, to, empty } = editor.state.selection;
    const selected = editor.state.doc.textBetween(from, to, ' ');
    const cleanText = text.trim();

    if (editor.isActive('link') && (empty || cleanText === selected.trim())) {
      editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
    } else if (cleanText) {
      editor
        .chain()
        .focus()
        .insertContentAt(
          { from, to },
          { type: 'text', text: cleanText, marks: [{ type: 'link', attrs: { href: normalized } }] },
        )
        .run();
    } else if (!empty && selected) {
      editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
    } else {
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: normalized,
          marks: [{ type: 'link', attrs: { href: normalized } }],
        })
        .run();
    }
    onOpenChange(false);
  };

  const removeLink = () => {
    if (!editor) return;
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    onOpenChange(false);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('linkDialogTitle')}
      size="sm"
      headerIcon={<Link2 className="h-4.5 w-4.5" aria-hidden />}
      footer={
        <>
          {hadLink ? (
            <Button variant="ghost" className="me-auto text-danger hover:bg-danger-soft" onClick={removeLink}>
              {t('linkRemove')}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onClick={apply}>
            {t('linkApply')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className={labelClass} htmlFor="editor-link-url">
            {t('linkUrlLabel')}
          </label>
          <input
            id="editor-link-url"
            dir="ltr"
            className={cn(inputClass, 'text-left')}
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                apply();
              }
            }}
            placeholder={t('linkUrlPlaceholder')}
            autoFocus
          />
        </div>
        <div>
          <label className={labelClass} htmlFor="editor-link-text">
            {t('linkTextLabel')}
          </label>
          <input
            id="editor-link-text"
            className={inputClass}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                apply();
              }
            }}
            placeholder={t('linkTextPlaceholder')}
          />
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
/*                           Internal link dialog                            */
/* -------------------------------------------------------------------------- */

interface InternalLinkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editor: Editor | null;
  currentNoteId: string;
}

export function InternalLinkDialog({ open, onOpenChange, editor, currentNoteId }: InternalLinkDialogProps) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<NoteSearchResultDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const load = useCallback(
    async (search: string) => {
      const requestId = ++requestIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const { notes } = await apiFetch<{ notes: NoteSearchResultDTO[] }>(
          `/api/negar/notes?q=${encodeURIComponent(search.trim())}`,
        );
        if (requestId === requestIdRef.current) {
          setResults(notes.filter((note) => note.id !== currentNoteId).slice(0, 30));
        }
      } catch (err) {
        if (requestId === requestIdRef.current) setError(errorMessage(err, locale));
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [currentNoteId, locale],
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    void load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void load(query);
    }, 220);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open]);

  const insert = (item: NoteSearchResultDTO) => {
    if (!editor) return;
    editor
      .chain()
      .focus()
      .insertContent([
        { type: 'internalLink', attrs: { noteId: item.id, label: item.title, missing: false } },
        { type: 'text', text: ' ' },
      ])
      .run();
    toast.success(t('internalLinkSelected', { name: item.title }));
    onOpenChange(false);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('internalLinkDialogTitle')}
      description={t('internalLinkHint')}
      size="md"
      headerIcon={<FileText className="h-4.5 w-4.5" aria-hidden />}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          className={cn(inputClass, 'ps-9')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('internalLinkSearchPlaceholder')}
          autoFocus
        />
      </div>
      <div className="scrollbar-thin mt-3 max-h-72 space-y-1 overflow-y-auto">
        {loading && results.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-muted">{t('loading')}</p>
        ) : null}
        {!loading && results.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-muted">
            {error ?? t('internalLinkNoResults')}
          </p>
        ) : null}
        {results.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => insert(item)}
            className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-start transition hover:bg-primary-soft/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
          >
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-primary">
              {item.dailyDate ? <FileSearch className="h-4 w-4" aria-hidden /> : <FileText className="h-4 w-4" aria-hidden />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-ink">{item.title || t('untitled')}</span>
              <span className="mt-0.5 flex items-center gap-1 truncate text-[12.5px] text-muted">
                <FolderOpen className="h-3 w-3 shrink-0" aria-hidden />
                {item.folderPath.join(' / ')}
              </span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Image dialog                                */
/* -------------------------------------------------------------------------- */

interface ImageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editor: Editor | null;
  noteId: string;
  onAttachmentAdded: (attachment: AttachmentDTO) => void;
}

export function ImageDialog({ open, onOpenChange, editor, noteId, onAttachmentAdded }: ImageDialogProps) {
  const { t, locale } = useI18n();
  const [source, setSource] = useState<'upload' | 'url'>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [alt, setAlt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setSource('upload');
    setFile(null);
    setUrl('');
    setAlt('');
    setError(null);
    setBusy(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [open]);

  const submit = async () => {
    if (!editor) return;
    setError(null);
    let src = '';
    if (source === 'upload') {
      if (!file) {
        setError(t('imageChooseFile'));
        return;
      }
      if (!file.type.startsWith('image/')) {
        setError(t('imageUploadFailed'));
        return;
      }
      setBusy(true);
      try {
        const formData = new FormData();
        formData.append('file', file);
        const { attachment } = await apiFetch<{ attachment: AttachmentDTO }>(
          `/api/negar/notes/${noteId}/attachments`,
          { method: 'POST', formData },
        );
        onAttachmentAdded(attachment);
        src = attachment.url;
      } catch (err) {
        setError(errorMessage(err, locale));
        setBusy(false);
        return;
      }
      setBusy(false);
    } else {
      const value = url.trim();
      const isAttachmentPath = value.startsWith('/api/negar/attachments/') && !value.includes('..');
      let valid = isAttachmentPath;
      if (!valid) {
        try {
          const parsed = new URL(value);
          valid = parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          valid = false;
        }
      }
      if (!valid) {
        setError(t('imageInvalidUrl'));
        return;
      }
      src = value;
    }

    editor.chain().focus().setImage({ src, alt: alt.trim() }).run();
    onOpenChange(false);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('imageDialogTitle')}
      size="sm"
      headerIcon={<ImagePlus className="h-4.5 w-4.5" aria-hidden />}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onClick={submit} loading={busy}>
            {busy ? t('imageUploading') : t('apply')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
          <button
            type="button"
            onClick={() => setSource('upload')}
            className={cn(
              'flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition',
              source === 'upload' ? 'bg-surface text-primary-strong shadow-sm' : 'text-muted hover:text-ink',
            )}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden />
            {t('imageUploadLabel')}
          </button>
          <button
            type="button"
            onClick={() => setSource('url')}
            className={cn(
              'flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition',
              source === 'url' ? 'bg-surface text-primary-strong shadow-sm' : 'text-muted hover:text-ink',
            )}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden />
            {t('imageUrlLabel')}
          </button>
        </div>

        {source === 'upload' ? (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              id="editor-image-file"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setError(null);
              }}
            />
            <label
              htmlFor="editor-image-file"
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-surface-2/50 px-4 py-6 text-center transition hover:border-primary/40 hover:bg-primary-soft/30"
            >
              <ImagePlus className="h-6 w-6 text-primary" aria-hidden />
              <span className="text-sm font-medium text-ink">{t('imageChooseFile')}</span>
              <span className="text-[12.5px] text-muted">{file ? t('imageSelectedFile', { name: file.name }) : 'PNG, JPG, GIF, WebP, SVG'}</span>
            </label>
          </div>
        ) : (
          <div>
            <label className={labelClass} htmlFor="editor-image-url">
              {t('imageUrlLabel')}
            </label>
            <input
              id="editor-image-url"
              dir="ltr"
              className={cn(inputClass, 'text-left')}
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setError(null);
              }}
              placeholder={t('imageUrlPlaceholder')}
              autoFocus
            />
          </div>
        )}

        <div>
          <label className={labelClass} htmlFor="editor-image-alt">
            {t('imageAltLabel')}
          </label>
          <input
            id="editor-image-alt"
            className={inputClass}
            value={alt}
            onChange={(event) => setAlt(event.target.value)}
            placeholder={t('imageAltPlaceholder')}
          />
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

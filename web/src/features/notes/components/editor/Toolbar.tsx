'use client';

import { useEffect, useReducer, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  ArrowLeftRight,
  Bold,
  Code,
  Columns3,
  FileText,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Rows3,
  SquareCode,
  StickyNote,
  Strikethrough,
  Superscript,
  Table2,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, inputClass } from '@/features/notes/components/ui/Button';
import { cn } from '@/features/notes/lib/utils';
import type { TextDirectionValue } from './extensions/text-direction';
import { TableToolbar } from './TableToolbar';

export type EditorDialogKind = 'link' | 'internal' | 'image';

interface ToolbarProps {
  editor: Editor | null;
  onOpenDialog: (dialog: EditorDialogKind) => void;
}

interface ToolButtonProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolButton({ label, active, disabled, onClick, children }: ToolButtonProps) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active ? true : undefined}
        disabled={disabled}
        onClick={onClick}
        className="ds-tool-btn"
      >
        {children}
      </button>
    </Tip>
  );
}

export function Toolbar({ editor, onOpenDialog }: ToolbarProps) {
  const { t } = useI18n();
  const [, force] = useReducer((value: number) => value + 1, 0);
  const [insertDialog, setInsertDialog] = useState<'details' | 'footnote' | null>(null);
  const [insertValue, setInsertValue] = useState('');

  useEffect(() => {
    if (!editor) return;
    const handler = () => force();
    editor.on('transaction', handler);
    editor.on('selectionUpdate', handler);
    return () => {
      editor.off('transaction', handler);
      editor.off('selectionUpdate', handler);
    };
  }, [editor]);

  if (!editor) {
    return <div className="h-11" aria-hidden />;
  }

  const headingActive = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
      ? 'h2'
      : editor.isActive('heading', { level: 3 })
        ? 'h3'
        : editor.isActive('heading', { level: 4 })
          ? 'h4'
          : 'p';

  const currentDir: TextDirectionValue =
    editor.isActive('heading')
      ? ((editor.getAttributes('heading').dir as TextDirectionValue) ?? 'auto')
      : ((editor.getAttributes('paragraph').dir as TextDirectionValue) ?? 'auto');

  const setDirection = (direction: TextDirectionValue) => {
    editor.chain().focus().setTextDirection(direction).run();
  };

  return (
    <div>
    <div
      className="ds-toolbar"
      role="toolbar"
      aria-label={t('editorToolbarLabel')}
    >
      <div className="flex items-center gap-0.5">
        <ToolButton label={t('toolbarUndo')} disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
          <Undo2 className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarRedo')} disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
          <Redo2 className="h-4 w-4" aria-hidden />
        </ToolButton>
      </div>

      <span className="ds-divider-v" aria-hidden />

      <select
        aria-label={t('toolbarParagraph')}
        className="ds-select-mini"
        value={headingActive}
        onChange={(event) => {
          const value = event.target.value;
          if (value === 'p') editor.chain().focus().setParagraph().run();
          else editor.chain().focus().toggleHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 | 4 }).run();
        }}
      >
        <option value="p">{t('toolbarParagraph')}</option>
        <option value="h1">{t('toolbarHeading1')}</option>
        <option value="h2">{t('toolbarHeading2')}</option>
        <option value="h3">{t('toolbarHeading3')}</option>
        <option value="h4">{t('toolbarHeading4')}</option>
      </select>

      <span className="ds-divider-v" aria-hidden />

      <div className="flex items-center gap-0.5">
        <ToolButton label={t('toolbarBold')} active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarItalic')} active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarUnderline')} active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <UnderlineIcon className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarStrike')} active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <Strikethrough className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarInlineCode')} active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()}>
          <Code className="h-4 w-4" aria-hidden />
        </ToolButton>
      </div>

      <span className="ds-divider-v" aria-hidden />

      <div className="flex items-center gap-0.5">
        <ToolButton label={t('toolbarBulletList')} active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          <List className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarOrderedList')} active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
          <ListOrdered className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarBlockquote')} active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
          <Quote className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarCodeBlock')} active={editor.isActive('codeBlock')} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
          <SquareCode className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarHr')} onClick={() => editor.chain().focus().setHorizontalRule().run()}>
          <Minus className="h-4 w-4" aria-hidden />
        </ToolButton>
      </div>

      <span className="ds-divider-v" aria-hidden />

      <div className="flex items-center gap-0.5">
        <ToolButton label={t('toolbarLink')} active={editor.isActive('link')} onClick={() => onOpenDialog('link')}>
          <Link2 className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarInternalLink')} onClick={() => onOpenDialog('internal')}>
          <StickyNote className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarImage')} onClick={() => onOpenDialog('image')}>
          <ImagePlus className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton label={t('toolbarTable')} onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
          <Table2 className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton
          label={t('toolbarDetails')}
          onClick={() => {
            setInsertValue('');
            setInsertDialog('details');
          }}
        >
          <FileText className="h-4 w-4" aria-hidden />
        </ToolButton>
        <ToolButton
          label={t('toolbarFootnote')}
          onClick={() => {
            setInsertValue('');
            setInsertDialog('footnote');
          }}
        >
          <Superscript className="h-4 w-4" aria-hidden />
        </ToolButton>
      </div>

      {editor.isActive('codeBlock') ? (
        <>
          <span className="ds-divider-v" aria-hidden />
          <select
            aria-label={t('codeLanguage')}
            title={t('codeLanguage')}
            value={(editor.getAttributes('codeBlock').language as string) ?? ''}
            onChange={(event) =>
              editor.chain().focus().updateAttributes('codeBlock', { language: event.target.value || null }).run()
            }
            className="ds-select-mini border-line bg-surface"
          >
            <option value="">{t('codeLanguage')}</option>
            <option value="js">JavaScript</option>
            <option value="ts">TypeScript</option>
            <option value="json">JSON</option>
            <option value="html">HTML</option>
            <option value="css">CSS</option>
            <option value="python">Python</option>
            <option value="sql">SQL</option>
            <option value="bash">Bash</option>
          </select>
        </>
      ) : null}

      {editor.isActive('table') ? (
        <>
          <span className="ds-divider-v" aria-hidden />
          <div className="flex items-center gap-0.5 rounded-lg bg-primary-soft/60 px-0.5">
            <ToolButton label={t('toolbarTableAddRow')} onClick={() => editor.chain().focus().addRowAfter().run()}>
              <Rows3 className="h-4 w-4" aria-hidden />
              <span className="text-[12.5px] font-semibold">+</span>
            </ToolButton>
            <ToolButton label={t('toolbarTableAddCol')} onClick={() => editor.chain().focus().addColumnAfter().run()}>
              <Columns3 className="h-4 w-4" aria-hidden />
              <span className="text-[12.5px] font-semibold">+</span>
            </ToolButton>
            <ToolButton label={t('toolbarTableDelRow')} onClick={() => editor.chain().focus().deleteRow().run()}>
              <Rows3 className="h-4 w-4 opacity-70" aria-hidden />
              <Minus className="h-3 w-3 text-danger" aria-hidden />
            </ToolButton>
            <ToolButton label={t('toolbarTableDelCol')} onClick={() => editor.chain().focus().deleteColumn().run()}>
              <Columns3 className="h-4 w-4 opacity-70" aria-hidden />
              <Minus className="h-3 w-3 text-danger" aria-hidden />
            </ToolButton>
            <ToolButton label={t('toolbarTableDelete')} onClick={() => editor.chain().focus().deleteTable().run()}>
              <Trash2 className="h-4 w-4 text-danger" aria-hidden />
            </ToolButton>
          </div>
        </>
      ) : null}

      <span className="ds-divider-v" aria-hidden />

      <div className="flex items-center gap-0.5" role="group" aria-label={t('toolbarDirection')}>
        <ArrowLeftRight className="mx-1 h-3.5 w-3.5 text-muted" aria-hidden />
        <ToolButton label={`${t('toolbarDirection')}: ${t('dirAuto')}`} active={currentDir === 'auto'} onClick={() => setDirection('auto')}>
          {t('dirAuto')}
        </ToolButton>
        <ToolButton label={`${t('toolbarDirection')}: ${t('dirRtl')}`} active={currentDir === 'rtl'} onClick={() => setDirection('rtl')}>
          RTL
        </ToolButton>
        <ToolButton label={`${t('toolbarDirection')}: ${t('dirLtr')}`} active={currentDir === 'ltr'} onClick={() => setDirection('ltr')}>
          LTR
        </ToolButton>
      </div>
    </div>
    {editor.isActive('table') ? <TableToolbar editor={editor} /> : null}
    <Modal
      open={insertDialog !== null}
      onOpenChange={(open) => {
        if (!open) setInsertDialog(null);
      }}
      title={insertDialog === 'details' ? t('toolbarDetails') : t('toolbarFootnote')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => setInsertDialog(null)}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!insertValue.trim()}
            onClick={() => {
              const value = insertValue.trim();
              if (!value) return;
              if (insertDialog === 'details') {
                editor.chain().focus().insertContent({ type: 'details', attrs: { summary: value }, content: [{ type: 'paragraph' }] }).run();
              } else {
                editor.chain().focus().insertContent({ type: 'footnoteRef', attrs: { id: crypto.randomUUID(), text: value } }).run();
              }
              setInsertDialog(null);
            }}
          >
            {t('insert')}
          </Button>
        </>
      }
    >
      <label className="block text-xs font-medium text-muted">
        {insertDialog === 'details' ? t('detailsSummary') : t('footnoteText')}
        <input
          autoFocus
          value={insertValue}
          onChange={(event) => setInsertValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && insertValue.trim()) {
              event.preventDefault();
              const value = insertValue.trim();
              if (insertDialog === 'details') {
                editor.chain().focus().insertContent({ type: 'details', attrs: { summary: value }, content: [{ type: 'paragraph' }] }).run();
              } else {
                editor.chain().focus().insertContent({ type: 'footnoteRef', attrs: { id: crypto.randomUUID(), text: value } }).run();
              }
              setInsertDialog(null);
            }
          }}
          placeholder={insertDialog === 'details' ? t('detailsSummaryPlaceholder') : t('footnoteTextPlaceholder')}
          className={cn(inputClass, 'mt-1.5')}
        />
      </label>
    </Modal>
    </div>
  );
}

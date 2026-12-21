'use client';

import { useEffect, useReducer, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  ArrowLeftRight,
  Bold,
  ChevronDown,
  ChevronUp,
  Code,
  Eraser,
  FileText,
  GripVertical,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Quote,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  SquareCode,
  StickyNote,
  Strikethrough,
  Superscript,
  Table2,
  Type,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/features/notes/components/ui/Dropdown';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, inputClass } from '@/features/notes/components/ui/Button';
import { cn } from '@/features/notes/lib/utils';
import { useUiStore } from '@/features/notes/stores/ui-store';
import {
  normalizeToolbarHidden,
  normalizeToolbarOrder,
  type ToolbarToolId,
} from '@/features/notes/lib/toolbar-config';
import type { TranslationKey } from '@/features/notes/lib/i18n';
import type { TextDirectionValue } from './extensions/text-direction';
import { TableInsertDialog } from './TableInsertDialog';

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

const TOOL_LABEL_KEYS: Record<ToolbarToolId, TranslationKey> = {
  undo: 'toolbarUndo',
  redo: 'toolbarRedo',
  paragraph: 'toolbarParagraph',
  bold: 'toolbarBold',
  italic: 'toolbarItalic',
  underline: 'toolbarUnderline',
  strike: 'toolbarStrike',
  bulletList: 'toolbarBulletList',
  orderedList: 'toolbarOrderedList',
  blockquote: 'toolbarBlockquote',
  link: 'toolbarLink',
  image: 'toolbarImage',
  table: 'toolbarTable',
  inlineCode: 'toolbarInlineCode',
  codeBlock: 'toolbarCodeBlock',
  hr: 'toolbarHr',
  internalLink: 'toolbarInternalLink',
  details: 'toolbarDetails',
  footnote: 'toolbarFootnote',
  direction: 'toolbarDirection',
  clearFormatting: 'toolbarClearFormatting',
};

const TOOL_ICONS: Record<ToolbarToolId, React.ReactNode> = {
  undo: <Undo2 className="h-3.5 w-3.5" aria-hidden />,
  redo: <Redo2 className="h-3.5 w-3.5" aria-hidden />,
  paragraph: <Type className="h-3.5 w-3.5" aria-hidden />,
  bold: <Bold className="h-3.5 w-3.5" aria-hidden />,
  italic: <Italic className="h-3.5 w-3.5" aria-hidden />,
  underline: <UnderlineIcon className="h-3.5 w-3.5" aria-hidden />,
  strike: <Strikethrough className="h-3.5 w-3.5" aria-hidden />,
  bulletList: <List className="h-3.5 w-3.5" aria-hidden />,
  orderedList: <ListOrdered className="h-3.5 w-3.5" aria-hidden />,
  blockquote: <Quote className="h-3.5 w-3.5" aria-hidden />,
  link: <Link2 className="h-3.5 w-3.5" aria-hidden />,
  image: <ImagePlus className="h-3.5 w-3.5" aria-hidden />,
  table: <Table2 className="h-3.5 w-3.5" aria-hidden />,
  inlineCode: <Code className="h-3.5 w-3.5" aria-hidden />,
  codeBlock: <SquareCode className="h-3.5 w-3.5" aria-hidden />,
  hr: <Minus className="h-3.5 w-3.5" aria-hidden />,
  internalLink: <StickyNote className="h-3.5 w-3.5" aria-hidden />,
  details: <FileText className="h-3.5 w-3.5" aria-hidden />,
  footnote: <Superscript className="h-3.5 w-3.5" aria-hidden />,
  direction: <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />,
  clearFormatting: <Eraser className="h-3.5 w-3.5" aria-hidden />,
};

const HEADING_OPTIONS: Array<{ value: string; labelKey: TranslationKey; level?: 1 | 2 | 3 | 4 }> = [
  { value: 'p', labelKey: 'toolbarParagraph' },
  { value: 'h1', labelKey: 'toolbarHeading1', level: 1 },
  { value: 'h2', labelKey: 'toolbarHeading2', level: 2 },
  { value: 'h3', labelKey: 'toolbarHeading3', level: 3 },
  { value: 'h4', labelKey: 'toolbarHeading4', level: 4 },
];

const DIRECTION_OPTIONS: Array<{ value: TextDirectionValue; labelKey: TranslationKey }> = [
  { value: 'auto', labelKey: 'dirAuto' },
  { value: 'rtl', labelKey: 'dirRtl' },
  { value: 'ltr', labelKey: 'dirLtr' },
];

export function Toolbar({ editor, onOpenDialog }: ToolbarProps) {
  const { t } = useI18n();
  const [, force] = useReducer((value: number) => value + 1, 0);
  const [insertDialog, setInsertDialog] = useState<'details' | 'footnote' | null>(null);
  const [insertValue, setInsertValue] = useState('');
  const [tableDialogOpen, setTableDialogOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [directionOpen, setDirectionOpen] = useState(false);
  const [dragId, setDragId] = useState<ToolbarToolId | null>(null);
  const [dialogDragId, setDialogDragId] = useState<ToolbarToolId | null>(null);

  const storedOrder = useUiStore((state) => state.toolbarOrder);
  const storedHidden = useUiStore((state) => state.toolbarHidden);
  const toggleToolbarTool = useUiStore((state) => state.toggleToolbarTool);
  const moveToolbarTool = useUiStore((state) => state.moveToolbarTool);
  const reorderToolbarTool = useUiStore((state) => state.reorderToolbarTool);
  const resetToolbar = useUiStore((state) => state.resetToolbar);

  const toolbarOrder = normalizeToolbarOrder(storedOrder);
  const toolbarHidden = normalizeToolbarHidden(storedHidden);
  const visibleTools = toolbarOrder.filter((id) => !toolbarHidden.includes(id));
  const moreTools = toolbarOrder.filter((id) => toolbarHidden.includes(id));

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
    return <div className="h-9" aria-hidden />;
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

  const setHeading = (value: string) => {
    const option = HEADING_OPTIONS.find((item) => item.value === value);
    if (!option || !option.level) editor.chain().focus().setParagraph().run();
    else editor.chain().focus().toggleHeading({ level: option.level }).run();
  };

  const setDirection = (direction: TextDirectionValue) => {
    setDirectionOpen(false);
    editor.chain().focus().setTextDirection(direction).run();
  };

  // Radix returns focus to the trigger on close; put the caret back in the editor so typing continues.
  const focusEditorOnClose = (event: Event) => {
    event.preventDefault();
    editor.commands.focus();
  };

  const toolLabel = (id: ToolbarToolId) => t(TOOL_LABEL_KEYS[id]);

  const isToolActive = (id: ToolbarToolId): boolean => {
    switch (id) {
      case 'bold':
        return editor.isActive('bold');
      case 'italic':
        return editor.isActive('italic');
      case 'underline':
        return editor.isActive('underline');
      case 'strike':
        return editor.isActive('strike');
      case 'bulletList':
        return editor.isActive('bulletList');
      case 'orderedList':
        return editor.isActive('orderedList');
      case 'blockquote':
        return editor.isActive('blockquote');
      case 'link':
        return editor.isActive('link');
      default:
        return false;
    }
  };

  const isToolDisabled = (id: ToolbarToolId): boolean => {
    if (id === 'undo') return !editor.can().undo();
    if (id === 'redo') return !editor.can().redo();
    return false;
  };

  const runTool = (id: ToolbarToolId) => {
    switch (id) {
      case 'undo':
        editor.chain().focus().undo().run();
        break;
      case 'redo':
        editor.chain().focus().redo().run();
        break;
      case 'bold':
        editor.chain().focus().toggleBold().run();
        break;
      case 'italic':
        editor.chain().focus().toggleItalic().run();
        break;
      case 'underline':
        editor.chain().focus().toggleUnderline().run();
        break;
      case 'strike':
        editor.chain().focus().toggleStrike().run();
        break;
      case 'bulletList':
        editor.chain().focus().toggleBulletList().run();
        break;
      case 'orderedList':
        editor.chain().focus().toggleOrderedList().run();
        break;
      case 'blockquote':
        editor.chain().focus().toggleBlockquote().run();
        break;
      case 'link':
        onOpenDialog('link');
        break;
      case 'image':
        onOpenDialog('image');
        break;
      case 'table':
        setTableDialogOpen(true);
        break;
      case 'inlineCode':
        editor.chain().focus().toggleCode().run();
        break;
      case 'codeBlock':
        editor.chain().focus().toggleCodeBlock().run();
        break;
      case 'hr':
        editor.chain().focus().setHorizontalRule().run();
        break;
      case 'internalLink':
        onOpenDialog('internal');
        break;
      case 'details':
        setInsertValue('');
        setInsertDialog('details');
        break;
      case 'footnote':
        setInsertValue('');
        setInsertDialog('footnote');
        break;
      case 'clearFormatting':
        editor.chain().focus().unsetAllMarks().clearNodes().run();
        break;
      default:
        break;
    }
  };

  const headingSelect = (
    <select
      aria-label={t('toolbarParagraph')}
      className="ds-select-mini shrink-0"
      value={headingActive}
      onChange={(event) => setHeading(event.target.value)}
    >
      {HEADING_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {t(option.labelKey)}
        </option>
      ))}
    </select>
  );


  const renderBarItem = (id: ToolbarToolId) => {
    if (id === 'paragraph') return headingSelect;
    if (id === 'direction') {
      return (
        <DropdownMenu open={directionOpen} onOpenChange={setDirectionOpen}>
          <Tip label={t('toolbarDirection')}>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={t('toolbarDirection')} className="ds-tool-btn">
                <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />
              </button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={focusEditorOnClose}>
            <DropdownMenuLabel>
              <span className="inline-flex items-center gap-1.5">
                <ArrowLeftRight className="h-3 w-3" aria-hidden />
                {t('toolbarDirection')}
              </span>
            </DropdownMenuLabel>
            {DIRECTION_OPTIONS.map((option) => (
              <DropdownMenuItem
                key={option.value}
                selected={currentDir === option.value}
                onSelect={() => setDirection(option.value)}
              >
                {t(option.labelKey)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    }
    const label = toolLabel(id);
    return (
      <ToolButton
        label={label}
        active={isToolActive(id)}
        disabled={isToolDisabled(id)}
        onClick={() => runTool(id)}
      >
        {TOOL_ICONS[id]}
      </ToolButton>
    );
  };

  const renderMoreItem = (id: ToolbarToolId) => {
    if (id === 'paragraph') {
      return (
        <DropdownMenuSub key={id}>
          <DropdownMenuSubTrigger icon={<Type />}>{t('toolbarParagraph')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-40">
            {HEADING_OPTIONS.map((option) => (
              <DropdownMenuItem
                key={option.value}
                selected={headingActive === option.value}
                onSelect={() => {
                  setMoreOpen(false);
                  setHeading(option.value);
                }}
              >
                {t(option.labelKey)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      );
    }
    if (id === 'direction') {
      return (
        <DropdownMenuSub key={id}>
          <DropdownMenuSubTrigger icon={<ArrowLeftRight />}>{t('toolbarDirection')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {DIRECTION_OPTIONS.map((option) => (
              <DropdownMenuItem
                key={option.value}
                selected={currentDir === option.value}
                onSelect={() => {
                  setMoreOpen(false);
                  setDirection(option.value);
                }}
              >
                {t(option.labelKey)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      );
    }
    if (id === 'details' || id === 'footnote') {
      return (
        <DropdownMenuItem
          key={id}
          icon={TOOL_ICONS[id]}
          onSelect={() => {
            setMoreOpen(false);
            setInsertValue('');
            setInsertDialog(id);
          }}
        >
          {toolLabel(id)}
        </DropdownMenuItem>
      );
    }
    return (
      <DropdownMenuItem
        key={id}
        icon={TOOL_ICONS[id]}
        selected={isToolActive(id)}
        onSelect={() => {
          setMoreOpen(false);
          runTool(id);
        }}
      >
        {toolLabel(id)}
      </DropdownMenuItem>
    );
  };

  const submitInsert = () => {
    const value = insertValue.trim();
    if (!value) return;
    if (insertDialog === 'details') {
      editor
        .chain()
        .focus()
        .insertContent({ type: 'details', attrs: { summary: value }, content: [{ type: 'paragraph' }] })
        .run();
    } else if (insertDialog === 'footnote') {
      editor
        .chain()
        .focus()
        .insertContent({ type: 'footnoteRef', attrs: { id: crypto.randomUUID(), text: value } })
        .run();
    }
    setInsertDialog(null);
  };

  return (
    <div>
      <div
        className="ds-toolbar ds-toolbar-capsule"
        role="toolbar"
        aria-label={t('editorToolbarLabel')}
      >
        {visibleTools.map((id) => (
          <div
            key={id}
            draggable
            className="ds-tool-drag flex shrink-0 items-center"
            data-dragging={dragId === id ? 'true' : undefined}
            onDragStart={(event) => {
              setDragId(id);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', id);
            }}
            onDragOver={(event) => {
              if (dragId && dragId !== id) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragId && dragId !== id) reorderToolbarTool(dragId, id);
              setDragId(null);
            }}
            onDragEnd={() => setDragId(null)}
          >
            {renderBarItem(id)}
          </div>
        ))}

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
              className="ds-select-mini shrink-0 border-line bg-surface"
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

        <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
          <Tip label={t('more')}>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={t('more')} className="ds-tool-btn shrink-0">
                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
              </button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end" className="w-52" onCloseAutoFocus={focusEditorOnClose}>
            {moreTools.map((id) => renderMoreItem(id))}
            {moreTools.length > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              icon={<SlidersHorizontal className="h-4 w-4" />}
              onSelect={() => {
                setMoreOpen(false);
                setCustomizeOpen(true);
              }}
            >
              {t('toolbarCustomize')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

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
            <Button variant="primary" size="sm" disabled={!insertValue.trim()} onClick={submitInsert}>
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
                submitInsert();
              }
            }}
            placeholder={insertDialog === 'details' ? t('detailsSummaryPlaceholder') : t('footnoteTextPlaceholder')}
            className={cn(inputClass, 'mt-1.5')}
          />
        </label>
      </Modal>

      <Modal
        open={customizeOpen}
        onOpenChange={setCustomizeOpen}
        title={t('toolbarCustomizeTitle')}
        description={t('toolbarCustomizeHint')}
        headerIcon={<SlidersHorizontal className="h-4 w-4" aria-hidden />}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={resetToolbar}
              className="me-auto"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              {t('toolbarReset')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => setCustomizeOpen(false)}>
              {t('close')}
            </Button>
          </>
        }
      >
        <div className="space-y-1">
          {toolbarOrder.map((id, index) => {
            const hidden = toolbarHidden.includes(id);
            return (
              <div
                key={id}
                draggable
                className="flex items-center gap-2 rounded-xl border border-line bg-surface px-2 py-1.5 transition-colors hover:border-line-strong"
                data-dragging={dialogDragId === id ? 'true' : undefined}
                onDragStart={(event) => {
                  setDialogDragId(id);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', id);
                }}
                onDragOver={(event) => {
                  if (dialogDragId && dialogDragId !== id) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dialogDragId && dialogDragId !== id) reorderToolbarTool(dialogDragId, id);
                  setDialogDragId(null);
                }}
                onDragEnd={() => setDialogDragId(null)}
              >
                <span className="cursor-grab text-muted active:cursor-grabbing" aria-hidden>
                  <GripVertical className="h-3.5 w-3.5" />
                </span>
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
                  {TOOL_ICONS[id]}
                </span>
                <span className={cn('min-w-0 flex-1 truncate text-[12.5px] font-medium', hidden ? 'text-muted' : 'text-ink')}>
                  {toolLabel(id)}
                </span>
                <Tip label={t('toolbarMoveUp')}>
                  <button
                    type="button"
                    aria-label={`${t('toolbarMoveUp')}: ${toolLabel(id)}`}
                    disabled={index === 0}
                    onClick={() => moveToolbarTool(id, -1)}
                    className="icon-btn icon-btn-sm"
                  >
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </Tip>
                <Tip label={t('toolbarMoveDown')}>
                  <button
                    type="button"
                    aria-label={`${t('toolbarMoveDown')}: ${toolLabel(id)}`}
                    disabled={index === toolbarOrder.length - 1}
                    onClick={() => moveToolbarTool(id, 1)}
                    className="icon-btn icon-btn-sm"
                  >
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </Tip>
                <button
                  type="button"
                  aria-pressed={!hidden}
                  aria-label={`${toolLabel(id)}: ${hidden ? t('toolbarInMore') : t('toolbarShowInBar')}`}
                  onClick={() => toggleToolbarTool(id)}
                  className={cn(
                    'shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                    hidden
                      ? 'border-line bg-surface-2 text-muted hover:text-ink'
                      : 'border-primary/40 bg-primary-soft text-primary-strong',
                  )}
                >
                  {hidden ? t('toolbarInMore') : t('toolbarShowInBar')}
                </button>
              </div>
            );
          })}
        </div>
      </Modal>

      <TableInsertDialog
        open={tableDialogOpen}
        onOpenChange={setTableDialogOpen}
        onInsert={(rows, cols, withHeaderRow) => {
          editor.chain().focus().insertTable({ rows, cols, withHeaderRow }).run();
        }}
      />
    </div>
  );
}

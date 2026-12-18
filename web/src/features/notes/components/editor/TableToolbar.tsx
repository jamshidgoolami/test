'use client';

import type { Editor } from '@tiptap/react';
import {
  AlignCenter,
  AlignEndHorizontal,
  AlignStartHorizontal,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  ClipboardCopy,
  Columns3,
  Merge,
  Minus,
  PaintBucket,
  Palette,
  Rows3,
  Split,
  TableProperties,
  Trash2,
} from 'lucide-react';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import { toast } from '@/features/notes/stores/toast-store';
import {
  changeRowHeight,
  copyCurrentTable,
  resetRowHeight,
  TABLE_CELL_BACKGROUNDS,
  TABLE_TEXT_COLORS,
} from './extensions/table';

interface TableToolbarProps {
  editor: Editor;
}

function Btn({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active ? true : undefined}
        disabled={disabled}
        onClick={onClick}
        className={`flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-[12.5px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-35 ${
          active ? 'bg-primary-soft text-primary-strong' : 'text-ink/80 hover:bg-surface hover:text-ink'
        }`}
      >
        {children}
      </button>
    </Tip>
  );
}

export function TableToolbar({ editor }: TableToolbarProps) {
  const { t } = useI18n();
  const cellAttrs = editor.getAttributes('tableCell');
  const headerAttrs = editor.getAttributes('tableHeader');
  const align = String(cellAttrs.textAlign ?? headerAttrs.textAlign ?? '');
  const bg = String(cellAttrs.backgroundColor ?? headerAttrs.backgroundColor ?? '');
  const color = String(cellAttrs.textColor ?? headerAttrs.textColor ?? '');
  const canMerge = editor.can().mergeCells();
  const canSplit = editor.can().splitCell();

  return (
    <div
      className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-primary/20 bg-primary-soft/30 px-2 py-1.5"
      role="toolbar"
      aria-label={t('tableTools')}
    >
      <span className="flex items-center gap-1 text-[12px] font-bold text-primary-strong">
        <TableProperties className="h-3.5 w-3.5" aria-hidden />
        {t('tableTools')}
      </span>

      <span className="flex items-center gap-0.5 rounded-lg bg-surface/70 p-0.5">
        <Btn label={t('tableAddRowAbove')} onClick={() => editor.chain().focus().addRowBefore().run()}>
          <ArrowUpToLine className="h-3.5 w-3.5" aria-hidden />
          <Rows3 className="h-3 w-3 opacity-60" aria-hidden />
        </Btn>
        <Btn label={t('tableAddRowBelow')} onClick={() => editor.chain().focus().addRowAfter().run()}>
          <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden />
          <Rows3 className="h-3 w-3 opacity-60" aria-hidden />
        </Btn>
        <Btn label={t('tableDelRow')} onClick={() => editor.chain().focus().deleteRow().run()}>
          <Rows3 className="h-3.5 w-3.5" aria-hidden />
          <Minus className="h-3 w-3 text-danger" aria-hidden />
        </Btn>
        <Btn label={t('tableAddColBefore')} onClick={() => editor.chain().focus().addColumnBefore().run()}>
          <ArrowRightToLine className="h-3.5 w-3.5 rtl:block ltr:hidden" aria-hidden />
          <ArrowLeftToLine className="h-3.5 w-3.5 hidden ltr:block" aria-hidden />
          <Columns3 className="h-3 w-3 opacity-60" aria-hidden />
        </Btn>
        <Btn label={t('tableAddColAfter')} onClick={() => editor.chain().focus().addColumnAfter().run()}>
          <ArrowLeftToLine className="h-3.5 w-3.5 rtl:block ltr:hidden" aria-hidden />
          <ArrowRightToLine className="h-3.5 w-3.5 hidden ltr:block" aria-hidden />
          <Columns3 className="h-3 w-3 opacity-60" aria-hidden />
        </Btn>
        <Btn label={t('tableDelCol')} onClick={() => editor.chain().focus().deleteColumn().run()}>
          <Columns3 className="h-3.5 w-3.5" aria-hidden />
          <Minus className="h-3 w-3 text-danger" aria-hidden />
        </Btn>
      </span>

      <span className="flex items-center gap-0.5 rounded-lg bg-surface/70 p-0.5">
        <Btn label={t('tableMerge')} disabled={!canMerge} onClick={() => editor.chain().focus().mergeCells().run()}>
          <Merge className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn label={t('tableSplit')} disabled={!canSplit} onClick={() => editor.chain().focus().splitCell().run()}>
          <Split className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn
          label={t('tableHeaderRow')}
          active={editor.isActive('tableHeader')}
          onClick={() => editor.chain().focus().toggleHeaderRow().run()}
        >
          <span className="text-[12px] font-bold">H</span>
        </Btn>
      </span>

      <span className="flex items-center gap-0.5 rounded-lg bg-surface/70 p-0.5">
        <Btn label={t('tableRowHeightDown')} onClick={() => changeRowHeight(editor, -12)}>
          <span className="text-[12px] font-bold leading-none">↕−</span>
        </Btn>
        <Btn label={t('tableRowHeightUp')} onClick={() => changeRowHeight(editor, 12)}>
          <span className="text-[12px] font-bold leading-none">↕+</span>
        </Btn>
        <Btn label={t('tableRowHeightReset')} onClick={() => resetRowHeight(editor)}>
          <span className="text-[11px] font-semibold leading-none">auto</span>
        </Btn>
      </span>

      <span className="flex items-center gap-0.5 rounded-lg bg-surface/70 p-0.5" role="group">
        <Btn label={t('tableAlignStart')} active={align === 'start'} onClick={() => editor.chain().focus().setCellAttribute('textAlign', 'start').run()}>
          <AlignStartHorizontal className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn label={t('tableAlignCenter')} active={align === 'center'} onClick={() => editor.chain().focus().setCellAttribute('textAlign', 'center').run()}>
          <AlignCenter className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn label={t('tableAlignEnd')} active={align === 'end' || align === 'right' || align === 'left'} onClick={() => editor.chain().focus().setCellAttribute('textAlign', 'end').run()}>
          <AlignEndHorizontal className="h-3.5 w-3.5" aria-hidden />
        </Btn>
      </span>

      <span className="flex items-center gap-1 rounded-lg bg-surface/70 px-1.5 py-1">
        <Tip label={t('tableBgColor')}>
          <span className="flex items-center text-muted" aria-hidden>
            <PaintBucket className="h-3.5 w-3.5" />
          </span>
        </Tip>
        {TABLE_CELL_BACKGROUNDS.map((option) => (
          <button
            key={option.value ?? 'none'}
            type="button"
            aria-label={`${t('tableBgColor')}: ${option.label}`}
            title={option.label}
            aria-pressed={bg === option.value}
            onClick={() => editor.chain().focus().setCellAttribute('backgroundColor', option.value).run()}
            className={`relative h-4.5 w-4.5 rounded-md border transition ${
              bg === option.value ? 'border-primary ring-2 ring-primary/25' : 'border-line hover:scale-110'
            }`}
            style={{ backgroundColor: option.value ?? 'transparent' }}
          >
            {option.value === null ? (
              <span className="absolute inset-0 flex items-center justify-center text-[11px] text-muted">/</span>
            ) : null}
          </button>
        ))}
      </span>

      <span className="flex items-center gap-1 rounded-lg bg-surface/70 px-1.5 py-1">
        <Tip label={t('tableTextColor')}>
          <span className="flex items-center text-muted" aria-hidden>
            <Palette className="h-3.5 w-3.5" />
          </span>
        </Tip>
        {TABLE_TEXT_COLORS.map((option) => (
          <button
            key={option.value ?? 'default'}
            type="button"
            aria-label={`${t('tableTextColor')}: ${option.label}`}
            title={option.label}
            aria-pressed={color === option.value}
            onClick={() => editor.chain().focus().setCellAttribute('textColor', option.value).run()}
            className={`flex h-4.5 w-4.5 items-center justify-center rounded-md border text-[12.5px] font-extrabold leading-none transition ${
              color === option.value ? 'border-primary ring-2 ring-primary/25' : 'border-line hover:scale-110'
            }`}
            style={{ color: option.value ?? 'var(--ink)' }}
          >
            A
          </button>
        ))}
      </span>

      <span className="flex items-center gap-0.5 rounded-lg bg-surface/70 p-0.5">
        <Btn
          label={t('tableCopy')}
          onClick={() => {
            void copyCurrentTable(editor).then((ok) => {
              if (ok) toast.success(t('tableCopied'));
              else toast.error(t('tableCopyFailed'));
            });
          }}
        >
          <ClipboardCopy className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn label={t('tableDelete')} onClick={() => editor.chain().focus().deleteTable().run()}>
          <Trash2 className="h-3.5 w-3.5 text-danger" aria-hidden />
        </Btn>
      </span>
    </div>
  );
}

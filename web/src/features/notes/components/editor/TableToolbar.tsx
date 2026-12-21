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
  ChevronsDown,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUp,
  ClipboardCopy,
  Columns3,
  Eraser,
  Merge,
  Minus,
  MoveHorizontal,
  PaintBucket,
  Rows3,
  Split,
  TableProperties,
  Trash2,
} from 'lucide-react';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { Tip } from '@/features/notes/components/ui/Tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/features/notes/components/ui/Dropdown';
import { toast } from '@/features/notes/stores/toast-store';
import { cn } from '@/features/notes/lib/utils';
import {
  changeRowHeight,
  clearCellFormatting,
  copyCurrentTable,
  moveCurrentColumn,
  moveCurrentRow,
  resetRowHeight,
  resetTableWidths,
  TABLE_CELL_BACKGROUNDS,
  TABLE_TEXT_COLORS,
  tableHeaderState,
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
        className={cn(
          'flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-[12.5px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-35',
          active ? 'bg-primary-soft text-primary-strong' : 'text-ink/80 hover:bg-surface hover:text-ink',
        )}
      >
        {children}
      </button>
    </Tip>
  );
}

function Group({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <span
      className="flex items-center gap-0.5 rounded-lg bg-surface/70 p-0.5"
      role="group"
      aria-label={label}
    >
      {children}
    </span>
  );
}

function ColorMenu({
  editor,
  label,
  attribute,
  value,
  options,
  trigger,
}: {
  editor: Editor;
  label: string;
  attribute: 'backgroundColor' | 'textColor';
  value: string | null;
  options: Array<{ value: string | null; labelKey: Parameters<ReturnType<typeof useI18n>['t']>[0] }>;
  trigger: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <DropdownMenu modal={false}>
      <Tip label={label}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={label}
            className="flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-ink/80 transition hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 data-[state=open]:bg-surface data-[state=open]:text-ink"
          >
            {trigger}
          </button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent
        align="start"
        className="w-48"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor.commands.focus();
        }}
      >
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value ?? 'default'}
            selected={value === option.value}
            icon={
              attribute === 'backgroundColor' ? (
                <span
                  data-swatch-bg={option.value ?? 'none'}
                  className={cn(
                    'block h-4 w-4 rounded border border-line',
                    !option.value && 'bg-transparent',
                  )}
                  style={option.value ? { backgroundColor: option.value } : undefined}
                />
              ) : (
                <span
                  data-swatch-text={option.value ?? 'default'}
                  className="block text-[13px] font-extrabold leading-none"
                  style={{ color: option.value ?? 'var(--ink)' }}
                >
                  A
                </span>
              )
            }
            onSelect={() => {
              editor.chain().focus().setCellAttribute(attribute, option.value).run();
            }}
          >
            {t(option.labelKey)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TableToolbar({ editor }: TableToolbarProps) {
  const { t } = useI18n();
  const cellAttrs = editor.getAttributes('tableCell');
  const headerAttrs = editor.getAttributes('tableHeader');
  const align = String(cellAttrs.textAlign ?? headerAttrs.textAlign ?? '');
  const bg = (cellAttrs.backgroundColor ?? headerAttrs.backgroundColor ?? null) as string | null;
  const color = (cellAttrs.textColor ?? headerAttrs.textColor ?? null) as string | null;
  const canMerge = editor.can().mergeCells();
  const canSplit = editor.can().splitCell();
  const headerState = tableHeaderState(editor);
  const rowIsHeader = headerState?.row ?? false;
  const colIsHeader = headerState?.column ?? false;
  const canMoveRowUp = Boolean(headerState && headerState.rowIndex > 0);
  const canMoveRowDown = Boolean(headerState && headerState.rowIndex < headerState.rowCount - 1);
  const canMoveColBefore = Boolean(headerState && headerState.colIndex > 0);
  const canMoveColAfter = Boolean(headerState && headerState.colIndex < headerState.colCount - 1);

  return (
    <div
      className="table-tools flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-primary/20 bg-primary-soft/30 px-2 py-1.5"
      role="toolbar"
      aria-label={t('tableTools')}
    >
      <span className="flex items-center gap-1 text-[12px] font-bold text-primary-strong">
        <TableProperties className="h-3.5 w-3.5" aria-hidden />
        {t('tableTools')}
      </span>

      <Group label={t('tableTools')}>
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
      </Group>

      <Group label={t('tableTools')}>
        <Btn
          label={t('tableMoveRowUp')}
          disabled={!canMoveRowUp}
          onClick={() => moveCurrentRow(editor, -1)}
        >
          <ChevronsUp className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn
          label={t('tableMoveRowDown')}
          disabled={!canMoveRowDown}
          onClick={() => moveCurrentRow(editor, 1)}
        >
          <ChevronsDown className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn
          label={t('tableMoveColBefore')}
          disabled={!canMoveColBefore}
          onClick={() => moveCurrentColumn(editor, -1)}
        >
          <ChevronsRight className="h-3.5 w-3.5 rtl:block ltr:hidden" aria-hidden />
          <ChevronsLeft className="h-3.5 w-3.5 hidden ltr:block" aria-hidden />
        </Btn>
        <Btn
          label={t('tableMoveColAfter')}
          disabled={!canMoveColAfter}
          onClick={() => moveCurrentColumn(editor, 1)}
        >
          <ChevronsLeft className="h-3.5 w-3.5 rtl:block ltr:hidden" aria-hidden />
          <ChevronsRight className="h-3.5 w-3.5 hidden ltr:block" aria-hidden />
        </Btn>
      </Group>

      <Group label={t('tableTools')}>
        <Btn label={t('tableMerge')} disabled={!canMerge} onClick={() => editor.chain().focus().mergeCells().run()}>
          <Merge className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn label={t('tableSplit')} disabled={!canSplit} onClick={() => editor.chain().focus().splitCell().run()}>
          <Split className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn
          label={t('tableHeaderRow')}
          active={rowIsHeader}
          onClick={() => editor.chain().focus().toggleHeaderRow().run()}
        >
          <span className="text-[12px] font-bold">H</span>
        </Btn>
        <Btn
          label={t('tableHeaderColumn')}
          active={colIsHeader}
          onClick={() => editor.chain().focus().toggleHeaderColumn().run()}
        >
          <span className="text-[12px] font-bold">V</span>
        </Btn>
      </Group>

      <Group label={t('tableTools')}>
        <Btn label={t('tableRowHeightDown')} onClick={() => changeRowHeight(editor, -12)}>
          <span className="text-[12px] font-bold leading-none">↕−</span>
        </Btn>
        <Btn label={t('tableRowHeightUp')} onClick={() => changeRowHeight(editor, 12)}>
          <span className="text-[12px] font-bold leading-none">↕+</span>
        </Btn>
        <Btn label={t('tableRowHeightReset')} onClick={() => resetRowHeight(editor)}>
          <span className="text-[11px] font-semibold leading-none">auto</span>
        </Btn>
      </Group>

      <Group label={t('tableTools')}>
        <Btn
          label={t('tableAlignStart')}
          active={align === 'start'}
          onClick={() => editor.chain().focus().setCellAttribute('textAlign', 'start').run()}
        >
          <AlignStartHorizontal className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn
          label={t('tableAlignCenter')}
          active={align === 'center'}
          onClick={() => editor.chain().focus().setCellAttribute('textAlign', 'center').run()}
        >
          <AlignCenter className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn
          label={t('tableAlignEnd')}
          active={align === 'end' || align === 'right' || align === 'left'}
          onClick={() => editor.chain().focus().setCellAttribute('textAlign', 'end').run()}
        >
          <AlignEndHorizontal className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn label={t('tableClearCells')} onClick={() => clearCellFormatting(editor)}>
          <Eraser className="h-3.5 w-3.5" aria-hidden />
        </Btn>
      </Group>

      <Group label={t('tableTools')}>
        <ColorMenu
          editor={editor}
          label={t('tableBgColor')}
          attribute="backgroundColor"
          value={bg}
          options={TABLE_CELL_BACKGROUNDS}
          trigger={
            <>
              <PaintBucket className="h-3.5 w-3.5" aria-hidden />
              <span
                data-swatch-bg={bg ?? 'none'}
                className={cn('block h-3 w-3 rounded border border-line', !bg && 'bg-transparent')}
                style={bg ? { backgroundColor: bg } : undefined}
              />
            </>
          }
        />
        <ColorMenu
          editor={editor}
          label={t('tableTextColor')}
          attribute="textColor"
          value={color}
          options={TABLE_TEXT_COLORS}
          trigger={
            <>
              <span
                data-swatch-text={color ?? 'default'}
                className="text-[13px] font-extrabold leading-none"
                style={{ color: color ?? 'var(--ink)' }}
              >
                A
              </span>
            </>
          }
        />
      </Group>

      <Group label={t('tableTools')}>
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
        <Btn
          label={t('tableResetWidths')}
          onClick={() => {
            if (resetTableWidths(editor)) toast.success(t('tableWidthsReset'));
          }}
        >
          <MoveHorizontal className="h-3.5 w-3.5" aria-hidden />
        </Btn>
        <Btn label={t('tableDelete')} onClick={() => editor.chain().focus().deleteTable().run()}>
          <Trash2 className="h-3.5 w-3.5 text-danger" aria-hidden />
        </Btn>
      </Group>
    </div>
  );
}

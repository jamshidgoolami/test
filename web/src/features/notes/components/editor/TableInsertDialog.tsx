'use client';

import { useEffect, useState } from 'react';
import { Table2 } from 'lucide-react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, inputClass, labelClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { cn } from '@/features/notes/lib/utils';

interface TableInsertDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInsert: (rows: number, cols: number, withHeaderRow: boolean) => void;
}

const GRID_SIZE = 8;
const MIN_SIZE = 1;
const MAX_SIZE = 20;

function clampSize(value: number): number {
  if (!Number.isFinite(value)) return MIN_SIZE;
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(value)));
}

/** Size picker for inserting a new table: quick grid plus exact row/column counts. */
export function TableInsertDialog({ open, onOpenChange, onInsert }: TableInsertDialogProps) {
  const { t } = useI18n();
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [withHeaderRow, setWithHeaderRow] = useState(true);
  const [hover, setHover] = useState<{ rows: number; cols: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setRows(3);
    setCols(3);
    setWithHeaderRow(true);
    setHover(null);
  }, [open]);

  const previewRows = hover?.rows ?? clampSize(rows);
  const previewCols = hover?.cols ?? clampSize(cols);

  const submit = () => {
    onInsert(clampSize(rows), clampSize(cols), withHeaderRow);
    onOpenChange(false);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('tableInsertTitle')}
      description={t('tableInsertDescription')}
      size="sm"
      headerIcon={<Table2 className="h-4 w-4" aria-hidden />}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" size="sm" onClick={submit}>
            {t('tableInsertAction')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-[12px] text-muted">{t('tableInsertHint')}</p>
          <div
            className="mx-auto grid w-fit gap-1 rounded-xl border border-line bg-surface-2/50 p-2"
            style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }}
            onMouseLeave={() => setHover(null)}
            role="group"
            aria-label={t('tableInsertSize', { rows: rows, cols: cols })}
          >
            {Array.from({ length: GRID_SIZE }, (_, rowIndex) => rowIndex + 1).map((rowNumber) =>
              Array.from({ length: GRID_SIZE }, (_, colIndex) => colIndex + 1).map((colNumber) => {
                const active = rowNumber <= previewRows && colNumber <= previewCols;
                return (
                  <button
                    key={`${rowNumber}-${colNumber}`}
                    type="button"
                    aria-label={t('tableInsertSize', { rows: rowNumber, cols: colNumber })}
                    aria-pressed={rowNumber === rows && colNumber === cols}
                    onMouseEnter={() => setHover({ rows: rowNumber, cols: colNumber })}
                    onFocus={() => setHover({ rows: rowNumber, cols: colNumber })}
                    onBlur={() => setHover(null)}
                    onClick={() => {
                      setRows(rowNumber);
                      setCols(colNumber);
                    }}
                    className={cn(
                      'h-6 w-6 rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                      active
                        ? 'border-primary bg-primary-soft'
                        : 'border-line bg-surface hover:border-primary/60',
                    )}
                  />
                );
              }),
            )}
          </div>
          <p className="mt-2 text-center text-[13px] font-bold text-primary-strong" aria-live="polite">
            {t('tableInsertSize', { rows, cols })}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className={labelClass}>
            {t('tableInsertRows')}
            <input
              type="number"
              min={MIN_SIZE}
              max={MAX_SIZE}
              value={rows}
              onChange={(event) => setRows(clampSize(Number(event.target.value)))}
              className={cn(inputClass, 'mt-1.5 h-9 text-center')}
            />
          </label>
          <label className={labelClass}>
            {t('tableInsertCols')}
            <input
              type="number"
              min={MIN_SIZE}
              max={MAX_SIZE}
              value={cols}
              onChange={(event) => setCols(clampSize(Number(event.target.value)))}
              className={cn(inputClass, 'mt-1.5 h-9 text-center')}
            />
          </label>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-surface-2/40 px-3 py-2.5 text-[13px] text-ink">
          <input
            type="checkbox"
            checked={withHeaderRow}
            onChange={(event) => setWithHeaderRow(event.target.checked)}
            className="h-4 w-4 accent-[var(--primary)]"
          />
          {t('tableInsertHeaderRow')}
        </label>
      </div>
    </Modal>
  );
}

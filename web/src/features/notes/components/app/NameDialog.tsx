'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Modal } from '@/features/notes/components/ui/Modal';
import { Button, inputClass, labelClass } from '@/features/notes/components/ui/Button';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { errorMessage } from '@/features/notes/lib/api-client';

interface NameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  initialValue?: string;
  placeholder?: string;
  submitLabel?: string;
  headerIcon?: ReactNode;
  onSubmit: (value: string) => Promise<void> | void;
}

export function NameDialog({
  open,
  onOpenChange,
  title,
  description,
  initialValue = '',
  placeholder,
  submitLabel,
  headerIcon,
  onSubmit,
}: NameDialogProps) {
  const { t, locale } = useI18n();
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setError(null);
      setBusy(false);
    }
  }, [open, initialValue]);

  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed) {
      setError(t('nameRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      title={title}
      description={description}
      size="sm"
      headerIcon={headerIcon}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} loading={busy}>
            {submitLabel ?? t('create')}
          </Button>
        </>
      }
    >
      <div>
        <label className={labelClass} htmlFor="negar-name-dialog-input">
          {t('nameLabel')}
        </label>
        <input
          id="negar-name-dialog-input"
          className={inputClass}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder={placeholder ?? t('namePlaceholder')}
          maxLength={120}
          autoFocus
        />
        {error ? <p className="mt-2 text-xs leading-6 text-danger">{error}</p> : null}
      </div>
    </Modal>
  );
}

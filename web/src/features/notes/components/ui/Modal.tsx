'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/features/notes/lib/utils';
import { useI18n } from '@/features/notes/hooks/use-i18n';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'calendar' | 'full';

const widths: Record<ModalSize, string> = {
  sm: '26rem',
  md: '33rem',
  lg: '44rem',
  xl: '56rem',
  calendar: '42rem',
  full: '78rem',
};

interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: ModalSize;
  headerIcon?: ReactNode;
  className?: string;
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
  headerIcon,
  className,
}: ModalProps) {
  const { t } = useI18n();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content
          className={cn('modal-content ngr-portal', className)}
          style={{ '--modal-width': widths[size] } as CSSProperties}
        >
          <div className="flex items-start gap-3 border-b border-line bg-surface px-5 py-4 sm:px-6">
            {headerIcon ? (
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                {headerIcon}
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-[15px] font-bold leading-7 tracking-tight text-ink">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-[12.5px] leading-6 text-muted">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close
              className="icon-btn icon-btn-sm -me-1 -mt-1"
              aria-label={t('close')}
            >
              <X className="h-4 w-4" aria-hidden />
            </Dialog.Close>
          </div>
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">{children}</div>
          {footer ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/60 px-5 py-3 sm:px-6">
              {footer}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

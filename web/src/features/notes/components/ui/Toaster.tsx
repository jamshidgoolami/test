'use client';

import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useToastStore } from '@/features/notes/stores/toast-store';
import { cn } from '@/features/notes/lib/utils';
import { useI18n } from '@/features/notes/hooks/use-i18n';

export function Toaster() {
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  const { t } = useI18n();

  return (
    <div
      className="pointer-events-none fixed bottom-4 end-4 z-[200] flex max-w-[min(92vw,24rem)] flex-col items-end gap-2"
      role="region"
      aria-live="polite"
    >
      {toasts.map((item) => (
        <div
          key={item.id}
          className={cn(
            'toast-item pointer-events-auto flex max-w-full items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] leading-6 shadow-lg',
            item.tone === 'error' && 'toast-error',
            item.tone === 'success' && 'toast-success',
            item.tone === 'info' && 'toast-info',
          )}
        >
          {item.tone === 'error' ? (
            <AlertCircle className="mt-1 h-4 w-4 shrink-0" aria-hidden />
          ) : item.tone === 'success' ? (
            <CheckCircle2 className="mt-1 h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <Info className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden />
          )}
          <span className="min-w-0 break-words">{item.message}</span>
          <button
            type="button"
            onClick={() => dismiss(item.id)}
            className="-me-1 ms-1 mt-0.5 rounded-md p-1 opacity-60 transition hover:bg-black/5 hover:opacity-100"
            aria-label={t('close')}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

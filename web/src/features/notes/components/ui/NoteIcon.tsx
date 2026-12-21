'use client';

import { cn } from '@/features/notes/lib/utils';
import { NOTE_ICON_INDEX, NOTE_ICON_PREFIX } from '@/features/notes/lib/note-icons';

const SIZES = {
  xs: { icon: 'h-3.5 w-3.5', text: 'text-[13px]' },
  sm: { icon: 'h-4 w-4', text: 'text-[15px]' },
  md: { icon: 'h-5 w-5', text: 'text-[18px]' },
  lg: { icon: 'h-6 w-6', text: 'text-[22px]' },
  title: { icon: 'h-[1.05em] w-[1.05em]', text: 'text-[0.95em]' },
} as const;

export type NoteIconSize = keyof typeof SIZES;

interface NoteIconProps {
  icon?: string | null;
  size?: NoteIconSize;
  className?: string;
}

/**
 * Renders a curated Lucide note icon (`lucide:Name`) in its category color.
 * Legacy emoji/text icons are still shown as plain text.
 */
export function NoteIcon({ icon, size = 'sm', className }: NoteIconProps) {
  const value = icon?.trim();
  if (!value) return null;

  if (value.startsWith(NOTE_ICON_PREFIX)) {
    const def = NOTE_ICON_INDEX[value.slice(NOTE_ICON_PREFIX.length)];
    if (!def) return null;
    const Icon = def.icon;
    return <Icon className={cn('shrink-0', SIZES[size].icon, def.colorClass, className)} aria-hidden />;
  }

  return (
    <span className={cn('shrink-0 leading-none', SIZES[size].text, className)} aria-hidden>
      {value}
    </span>
  );
}

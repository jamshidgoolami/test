'use client';

import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from 'react';
import { Check, ChevronLeft } from 'lucide-react';
import { cn } from '@/features/notes/lib/utils';

export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;

export const DropdownMenuContent = forwardRef<
  ElementRef<typeof DropdownPrimitive.Content>,
  ComponentPropsWithoutRef<typeof DropdownPrimitive.Content>
>(function DropdownMenuContent({ className, sideOffset = 6, align = 'start', ...props }, ref) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        align={align}
        collisionPadding={10}
        className={cn('menu-content ngr-portal', className)}
        {...props}
      />
    </DropdownPrimitive.Portal>
  );
});

interface ItemProps extends ComponentPropsWithoutRef<typeof DropdownPrimitive.Item> {
  icon?: ReactNode;
  destructive?: boolean;
  selected?: boolean;
}

export const DropdownMenuItem = forwardRef<ElementRef<typeof DropdownPrimitive.Item>, ItemProps>(
  function DropdownMenuItem({ className, icon, destructive, selected, children, ...props }, ref) {
    return (
      <DropdownPrimitive.Item
        ref={ref}
        className={cn(
          'relative flex cursor-pointer select-none items-center gap-2.5 rounded-[0.6rem] px-2.5 py-2 text-[13px] outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
          destructive
            ? 'text-danger data-[highlighted]:bg-danger-soft'
            : 'text-ink data-[highlighted]:bg-surface-2',
          className,
        )}
        {...props}
      >
        {icon ? <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted [&_svg]:h-4 [&_svg]:w-4">{icon}</span> : null}
        <span className="min-w-0 flex-1">{children}</span>
        {selected ? <Check className="h-4 w-4 shrink-0 text-primary" /> : null}
      </DropdownPrimitive.Item>
    );
  },
);

export const DropdownMenuSub = DropdownPrimitive.Sub;
export const DropdownMenuSubContent = forwardRef<
  ElementRef<typeof DropdownPrimitive.SubContent>,
  ComponentPropsWithoutRef<typeof DropdownPrimitive.SubContent>
>(function DropdownMenuSubContent({ className, sideOffset = 6, ...props }, ref) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.SubContent
        ref={ref}
        sideOffset={sideOffset}
        collisionPadding={10}
        className={cn('menu-content ngr-portal', className)}
        {...props}
      />
    </DropdownPrimitive.Portal>
  );
});

export const DropdownMenuSubTrigger = forwardRef<
  ElementRef<typeof DropdownPrimitive.SubTrigger>,
  ComponentPropsWithoutRef<typeof DropdownPrimitive.SubTrigger> & { icon?: ReactNode }
>(function DropdownMenuSubTrigger({ className, icon, children, ...props }, ref) {
  return (
    <DropdownPrimitive.SubTrigger
      ref={ref}
      className={cn(
        'relative flex cursor-pointer select-none items-center gap-2.5 rounded-[0.6rem] px-2.5 py-2 text-[13px] text-ink outline-none transition-colors data-[state=open]:bg-surface-2 data-[highlighted]:bg-surface-2',
        className,
      )}
      {...props}
    >
      {icon ? <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted [&_svg]:h-4 [&_svg]:w-4">{icon}</span> : null}
      <span className="min-w-0 flex-1">{children}</span>
      <ChevronLeft className="h-4 w-4 shrink-0 opacity-60 rtl:rotate-180" aria-hidden />
    </DropdownPrimitive.SubTrigger>
  );
});

export function DropdownMenuSeparator() {
  return <DropdownPrimitive.Separator className="my-1 h-px bg-line" />;
}

export function DropdownMenuLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownPrimitive.Label className="ds-label px-2.5 pb-1 pt-2">
      {children}
    </DropdownPrimitive.Label>
  );
}

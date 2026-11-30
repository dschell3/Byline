import type { ReactNode } from 'react';

// SCRUM-25: a key as it is printed on the keyboard, for the shortcut hints on P19 and P20.
// Hidden from screen readers where a button already says the same thing through
// aria-keyshortcuts; pass `spoken` where the key is the only thing saying it.
export function Kbd({ children, spoken = false }: { children: ReactNode; spoken?: boolean }) {
  return (
    <kbd
      aria-hidden={spoken ? undefined : true}
      className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-sm border border-line bg-surface-recessed px-1 font-sans text-meta font-semibold leading-none text-ink"
    >
      {children}
    </kbd>
  );
}

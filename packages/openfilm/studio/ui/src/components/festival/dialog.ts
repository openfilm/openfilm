import type { KeyboardEvent } from 'react';

// LargeDialog checks for a modal in capture, then handles unclaimed Escape keys in bubble.
// Leave the native dialog's default cancel action intact and keep its parent page open.
export const festivalModal = {
  'aria-modal': true,
  onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') event.stopPropagation();
  },
} as const;

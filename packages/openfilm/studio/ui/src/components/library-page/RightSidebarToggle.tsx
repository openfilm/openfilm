import type { ComponentPropsWithRef } from 'react';
import { useSpaceText } from '@/i18n/library-files';
import css from './page.module.css';

type Props = ComponentPropsWithRef<'button'> & { open: boolean };

export function RightSidebarToggle({ open, className, ...props }: Props) {
  const words = useSpaceText();
  const label = words(open ? 'collapseRightSidebar' : 'expandRightSidebar');
  return (
    <button {...props} type="button" className={className ? `${css.rightToggle} ${className}` : css.rightToggle}
      title={label} aria-label={label} aria-expanded={open}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.55"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15.5 3v12M2.5 9H12" />
        <path d={open ? 'M8 5l4 4-4 4' : 'M6.5 5l-4 4 4 4'} />
      </svg>
    </button>
  );
}

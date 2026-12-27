/** A folder with papers standing out of it opens the Library from the sidebar, Chat and the project’s media browser. */
export function LibraryIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden data-library-icon="">
      <path d="M2.6 10.2a2 2 0 0 1 2-2h2.9a2 2 0 0 1 1.46.63l1.48 1.57a2 2 0 0 0 1.46.63h7.5a2 2 0 0 1 2 2v5.5a2.4 2.4 0 0 1-2.4 2.4H5a2.4 2.4 0 0 1-2.4-2.4Z" />
      <path d="M4.5 8.2V5.6a2 2 0 0 1 2-2h7.3a2 2 0 0 1 2 2v5.43M15.8 6.2h1.9a2 2 0 0 1 2 2v2.83" />
    </svg>
  );
}

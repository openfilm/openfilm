/** "CC" in a rounded box: a sound whose words are known (a transcript beside it), the captions' own mark. */
export function CcMark({ size = 13, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden className={className}>
      <rect x="1.25" y="3.25" width="13.5" height="9.5" rx="2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M7 6.9v-.1a.9.9 0 0 0-.9-.9h-.9a.9.9 0 0 0-.9.9v2.4a.9.9 0 0 0 .9.9h.9a.9.9 0 0 0 .9-.9v-.1M11.8 6.9v-.1a.9.9 0 0 0-.9-.9H10a.9.9 0 0 0-.9.9v2.4a.9.9 0 0 0 .9.9h.9a.9.9 0 0 0 .9-.9v-.1"
        stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

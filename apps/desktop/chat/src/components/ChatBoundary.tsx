import React from 'react';
import { useT } from '@/i18n';

/** A failed message leaves the composer and navigation mounted. The pane has a separate fallback
 * for errors that happen before the message list is built. Only retry on an explicit request. */
export class ChatBoundary extends React.Component<{
  children: React.ReactNode;
  fallback?: (retry: () => void) => React.ReactNode;
}> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    // Error messages may include the user's prompt or attachment. Keep only the component trace.
    console.error('[chat] render failed', error instanceof Error ? error.name : 'Error', info.componentStack);
  }
  retry = () => this.setState({ failed: false });
  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback ? this.props.fallback(this.retry) : <TurnError retry={this.retry} />;
  }
}

function TurnError({ retry }: { retry: () => void }) {
  const t = useT();
  return (
    <div role="status" className="flex items-center gap-2 py-2 text-[12px] text-[var(--text-muted)]">
      <span>{t('project.turnRenderFailed')}</span>
      <button type="button" onClick={retry} className="underline underline-offset-2">{t('project.retry')}</button>
    </div>
  );
}

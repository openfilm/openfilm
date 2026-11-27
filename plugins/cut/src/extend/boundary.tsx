/**
 * What a plugin draws in Cut (extend/), kept apart: one that fails draws a line saying so in its place, and Cut and the
 * other plugins' go on.
 */
import * as React from 'react';

export class PluginBoundary extends React.Component<{ plugin: string; children: React.ReactNode }, { failed: string | null }> {
  override state: { failed: string | null } = { failed: null };

  static getDerivedStateFromError(error: unknown): { failed: string } {
    return { failed: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: unknown): void {
    console.error(`The ${this.props.plugin} plugin failed in Cut:`, error);
  }

  override render(): React.ReactNode {
    if (this.state.failed == null) return this.props.children;
    return (
      <div data-plugin-failed={this.props.plugin} className="px-3 py-2 text-[11px] leading-4 text-[var(--text-faint)]">
        {this.props.plugin}: {this.state.failed}
      </div>
    );
  }
}

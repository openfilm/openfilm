import * as React from 'react';
import { useT } from '@/i18n';
import { COMMUNITY, type PublishToolKind } from '@/lib/library-kinds';
import { lazyPage } from '@/lib/lazy-page';
import type { CommunityToolKind } from '@/lib/plugins-window';
import { PageLoadFailure } from '../PageLoadFailure';
import { Frame, type Chip } from './Frame';

export interface ToolCommunityProps {
  page: CommunityToolKind;
  item: string;
  chips: readonly Chip[];
  onChip: (id: string) => void;
}

const LibraryTools = lazyPage(() => import('../chat-home/LibraryTools').then(m => m.LibraryTools),
  (_, retry) => <PageLoadFailure retry={retry} />);

export function ToolCommunity(props: ToolCommunityProps) {
  const t = useT();
  const { page, item, chips, onChip } = props;
  return <React.Suspense fallback={<Frame at={page} title={t('homePage.group_tools')} order={[]} chips={chips} chip={COMMUNITY} onChip={onChip}>{null}</Frame>}>
    <LibraryTools key={item} {...props} />
  </React.Suspense>;
}

export interface ToolPublicationProps extends Pick<ToolCommunityProps, 'chips' | 'onChip'> {
  kind: PublishToolKind;
}

const Publisher = lazyPage(() => import('./ToolPublish').then(m => m.ToolPublish),
  (_, retry) => <PageLoadFailure retry={retry} />);

export function ToolPublication(props: ToolPublicationProps) {
  const t = useT();
  return <React.Suspense fallback={<Frame at="publish" title={t('homeTools.publish')} order={[]} chips={props.chips} chip={COMMUNITY} onChip={props.onChip}>{null}</Frame>}>
    <Publisher key={props.kind} {...props} />
  </React.Suspense>;
}

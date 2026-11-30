/**
 * Captions made from the edit's toolbar (the timeline's 字幕 button, at its end), in the inspector, not the chat's
 * Assets: what is said in the film transcribed, a file of captions brought in, or lines typed by hand
 * (library/CaptionsPane), each a tab of the inspector's own.
 */
import * as React from 'react';
import { useT } from 'openfilm/studio/react';
import { CaptionsPane, type CaptionsActions, type CaptionsSource } from '@openfilm/film/page';
import { InspectorPanel } from './InspectorPanel';

export function CaptionsMaker({ actions, width, onClose }: { actions: CaptionsActions; width: number; onClose: () => void }) {
  const t = useT();
  const [source, setSource] = React.useState<CaptionsSource>('speech');
  const tabs = [
    { id: 'speech', label: t('plugin.cut.assetDrawer.captionsFromSpeech') },
    { id: 'file', label: t('plugin.cut.assetDrawer.captionsFromFile') },
    { id: 'hand', label: t('plugin.cut.assetDrawer.captionsByHand') },
  ];
  return (
    <InspectorPanel title={t('plugin.cut.assetDrawer.cat_captions')} width={width} onClose={onClose} tabs={tabs} tab={source} onTab={(id) => setSource(id as CaptionsSource)}>
      <div data-captions-maker="" className="-mx-3 flex h-full min-h-0 flex-col"><CaptionsPane actions={actions} source={source} /></div>
    </InspectorPanel>
  );
}

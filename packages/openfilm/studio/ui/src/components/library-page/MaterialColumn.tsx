/**
 * Beside the materials of a kind: one's own first, then the parts what the Community has is looked for by, each kind's own
 * (a mood for music, a tone for a filter, an occasion for a template). How many there are stands at the end of each.
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { materialWords } from '@/i18n/materials';
import { CAPTIONS, showLibrarySpot, useLibrarySpot } from '@/lib/library-kinds';
import { shelved, type PartedKind } from '@/lib/library-parts';
import { alikeCell } from './alike';
import { AssetMark } from './asset-marks';
import { Column, ColumnPart, Row } from './Column';
import { ColumnFoot, COMMUNITY, MINE } from './ColumnFoot';
import { queryCell } from './desk';
import { likeCell } from './moments';
import { useOwnPart } from './own-part';
import { showPart, useWithPack } from './parted';
import { PartMark } from './part-marks';
import type { ThingOf } from './things';

const NONE: readonly ThingOf<'item'>[] = [];

/** `sought`: something is looked for in all of the Library, and no part of this is shown. */
export function MaterialColumn({ kind, sought }: { kind: PartedKind; sought: boolean }) {
  const t = useT();
  const lang = useLanguage();
  const words = useColumnText();
  const { at } = useLibrarySpot();
  const { all, mine, part } = useOwnPart(kind);
  const parts = useWithPack(part, all ?? NONE, React.useMemo(() => shelved(kind, all ?? NONE, (thing) => thing.item, lang), [kind, all, lang]));
  const packs = parts.filter(({ id }) => id.startsWith('pack:')), shelves = parts.filter(({ id }) => !id.startsWith('pack:'));
  const lit = sought ? null : kind === 'text' && at === CAPTIONS ? CAPTIONS : part || COMMUNITY;
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [lit]);
  const go = (to: string) => {
    queryCell.set('');
    likeCell.set(null);
    alikeCell.set(null);
    if (to !== CAPTIONS) showPart(kind, to === COMMUNITY ? '' : to);
    showLibrarySpot({ kind, at: to === CAPTIONS ? CAPTIONS : '' });
  };
  const row = (id: string, name: string, mark: React.ReactNode, count?: number) => <Row key={id} at={id} name={name} mark={mark} count={count} lit={id === lit} stop={id === (lit ?? MINE)} asked={false} onGo={() => go(id)} />;
  return (
    <Column of={kind} box={box} label={t(`libraryKinds.${kind}`)} go={go} foot={<ColumnFoot lit={lit} onGo={() => go(COMMUNITY)} />}>
      <div role="group">{row(MINE, materialWords(lang).mine[kind], <AssetMark name={kind} />, mine.length)}</div>
      {packs.length ? <ColumnPart id="packs" name={words('packs')}>{packs.map(({ id, name, things }) => row(id, name, <PartMark kind={kind} part={id} />, things.length))}</ColumnPart> : null}
      {shelves.length || kind === 'text' ? <ColumnPart id={`by:${kind}`} name={words(`by_${kind}`)}>
        {shelves.map(({ id, name, things }) => row(id, name, <PartMark kind={kind} part={id} />, things.length))}
        {kind === 'text' ? row(CAPTIONS, t('libraryKinds.caption'), <PartMark kind="text" part="caption" />) : null}
      </ColumnPart> : null}
    </Column>
  );
}

/** All the words one gave to one's files, the most used first: pressed, the files with it; each can be called something else, or taken off all of them. */
import * as React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { TAGS, tagPlace } from '@/lib/library-kinds';
import { libraryMeta } from '@/lib/library-meta';
import type { Asked } from '@/lib/library-search';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryWall } from '@/lib/library-wall';
import { ContextMenu } from '../ContextMenu';
import { useDesk } from './desk';
import { Blank, Frame } from './Frame';
import { useHere } from './here';
import { nameHere, NameField, useNaming } from './naming';
import css from './sites.module.css';
import { useSpaceText } from '@/i18n/library-files';
import { fillIn } from './words';

const NONE: readonly [] = [];

export function TagsPage({ asked }: { asked: Asked }) {
  const t = useT();
  const lang = useLanguage();
  const words = useSpaceText();
  const desk = useDesk();
  const wall = useLibraryWall();
  const [menu, setMenu] = React.useState<{ x: number; y: number; tag: string } | null>(null);
  const typed = asked.words.join(' ').toLocaleLowerCase();
  const tags = React.useMemo(() => {
    const of = new Map<string, string[]>();
    for (const file of wall.files) for (const tag of file.tags ?? []) { const its = of.get(tag); if (its) its.push(file.path); else of.set(tag, [file.path]); }
    return [...of].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b, lang));
  }, [wall.files, lang]);
  /* all that has one is told of beside them */
  const tagged = React.useMemo(() => wall.files.filter((file) => file.tags?.length), [wall.files]);
  useHere(wall.ready ? { title: words('allTags'), all: tagged, shown: tagged, kind: '' } : null);
  const shown = tags.filter(([tag]) => tag.toLocaleLowerCase().includes(typed));
  const edit = (paths: string[], change: Parameters<typeof libraryMeta.edit>[1]) => libraryMeta.edit(paths, change).catch((error: unknown) => { sayError(t('libraryPage.failed')); throw error; });
  const rename = (tag: string, paths: string[]) => nameHere({ of: tagOf(tag), value: tag, anew: true, run: (next) => edit(paths, { tags: { add: [next], remove: [tag] } }).catch(() => {}) });
  const remove = (tag: string, paths: string[]) => void edit(paths, { tags: { remove: [tag] } }).then(() => say(fillIn(words('tagGone'), { name: tag }), { undo: () => edit(paths, { tags: { add: [tag] } }) }), () => {});
  const asking = menu && tags.find(([tag]) => tag === menu.tag);
  return (
    <Frame at={TAGS} title={words('allTags')} order={NONE}>
      {shown.length ? (
        <div className={css.tags} data-library-tags="">
          {shown.map(([tag, paths]) => (
            <Tag key={tag} tag={tag} n={paths.length} asked={menu?.tag === tag} onGo={() => desk.go({ kind: 'files', at: tagPlace(tag) })} onMenu={(x, y) => setMenu({ x, y, tag })} />
          ))}
        </div>
      ) : wall.ready ? typed ? <Blank title={fillIn(t('libraryPage.notFound'), { words: asked.words.join(' ') })} /> : <Blank title={words('tagsNone')}>{words('tagsNoneSay')}</Blank> : null}
      {menu && asking ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { id: 'name', icon: <Pencil size={14} />, label: words('rename'), onSelect: () => rename(menu.tag, asking[1]) },
        { id: 'line', separator: true },
        { id: 'remove', icon: <Trash2 size={14} />, label: words('removeSite'), onSelect: () => remove(menu.tag, asking[1]) },
      ]} /> : null}
    </Frame>
  );
}

const tagOf = (tag: string) => `tag:${tag}`;
function Tag({ tag, n, asked, onGo, onMenu }: { tag: string; n: number; asked: boolean; onGo: () => void; onMenu: (x: number, y: number) => void }) {
  const { naming, name } = useNaming(tagOf(tag), tag);
  const said = <small>{n.toLocaleString()}</small>;
  if (naming) return <div className={css.tag} data-names={tagOf(tag)} data-tag-page={tag}><NameField naming={naming} />{said}</div>;
  return (
    <button type="button" className={css.tag} data-names={tagOf(tag)} data-tag-page={tag} data-asked={asked || undefined} onClick={onGo}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onMenu(event.clientX, event.clientY); }}>
      <span>{name}</span>{said}
    </button>
  );
}

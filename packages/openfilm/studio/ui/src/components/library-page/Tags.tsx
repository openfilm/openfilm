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
import { askCell } from './ask';
import { useDesk } from './desk';
import { Blank, Frame } from './Frame';
import { useHere } from './here';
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
  const rename = (tag: string, paths: string[]) => askCell.set({
    title: words('rename'), value: tag, action: words('save'),
    run: (next) => (next === tag ? undefined : edit(paths, { tags: { add: [next.slice(0, 60)], remove: [tag] } })),
  });
  const remove = (tag: string, paths: string[]) => void edit(paths, { tags: { remove: [tag] } }).then(() => say(fillIn(words('tagGone'), { name: tag }), { undo: () => edit(paths, { tags: { add: [tag] } }) }), () => {});
  const asking = menu && tags.find(([tag]) => tag === menu.tag);
  return (
    <Frame at={TAGS} title={words('allTags')} order={NONE}>
      {shown.length ? (
        <div className={css.tags} data-library-tags="">
          {shown.map(([tag, paths]) => (
            <button key={tag} type="button" className={css.tag} data-tag-page={tag} data-asked={menu?.tag === tag || undefined} onClick={() => desk.go({ kind: 'files', at: tagPlace(tag) })}
              onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, tag }); }}>
              <span>{tag}</span><small>{paths.length.toLocaleString()}</small>
            </button>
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

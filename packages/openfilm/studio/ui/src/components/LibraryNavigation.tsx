/**
 * The desktop Assets and Tools branches, each a tree under its row. A thin line goes from Assets to its three groups and from each group
 * to what is in it, bent into the last row and the one shown; the way to that one is a little brighter. The groups'
 * headings disclose them without navigating. The groups, and the rows of each, are dragged into the order the person wants
 * (lib/asset-order; with the keyboard: ⌥ and the arrows).
 */
import * as React from 'react';
import { Pencil } from 'lucide-react';
import { useT } from '@/i18n';
import { ASSET_SECTIONS, MATERIALS, SUBJECTS, assetSection, type AssetSection } from '@/lib/asset-sections';
import { placeAssets, placed, stepped, useAssetOrder, type AssetList } from '@/lib/asset-order';
import { diskOf } from '@/lib/library-away';
import { FIRST_SPOT, librarySpot, sameSpot, showLibrarySpot, TOOL_KINDS, useLibrarySpot, type LibraryKind, type LibraryRowKind } from '@/lib/library-kinds';
import { sayError } from '@/lib/library-undo';
import { useLibraryAway } from '@/lib/library-wall';
import { changeSpace, reloadSpaces, useFileSpaces } from '@/lib/file-spaces';
import { useSubjectSections } from './library-page/subject-sections';
import { useSpaceText } from '@/i18n/library-files';
import { NewFileLibrary } from './library-page/SpacePicker';
import { useSpaceNaming } from './library-page/space-naming';
import { AssetMark } from './library-page/asset-marks';
import { ToolsButton } from './ToolsButton';
import { InlineName } from './InlineName';
import { LibraryIcon } from './LibraryIcon';
import { KindMark } from './library-page/kind-mark';
import { Unfold } from './Unfold';
import { useSorting } from './use-sorting';
import { LeftDrops } from './library-page/LeftDrops';
import { queryCell } from './library-page/desk';
import styles from './LibraryNavigation.module.css';

type Branch = { open: boolean; listId: string; shown: boolean; onShow: () => void };

const GROUPS = ASSET_SECTIONS.map(({ id }) => id);

/** Where what is dragged would land: over the row, or under it. */
const Landing = ({ edge }: { edge: 'before' | 'after' | undefined }) => (edge ? <i className={styles.landing} data-edge={edge} aria-hidden /> : null);

/** Enter a branch, or fold its navigation while keeping the current page. */
export function LibraryHub({ page, open, listId, shown, lit = false, onShow, setOpen }: Branch & {
  page: 'library' | 'tools';
  lit?: boolean;
  setOpen: (open: boolean) => void;
}) {
  const t = useT();
  const hub = React.useRef<HTMLDivElement>(null);
  const tools = page === 'tools';
  const Button = tools ? ToolsButton : 'button';
  const name = t(tools ? 'desktopNavigation.libToolsHead' : 'desktopNavigation.library');
  const current = lit || (shown && !open);
  const spaceText = useSpaceText();
  const { files } = useAssetOrder();
  const { scope, ready, failed } = useFileSpaces();
  const [entering, setEntering] = React.useState(false);
  const enter = () => {
    if (shown) { setOpen(!open); return; }
    if (!tools) {
      queryCell.set('', 'page');
      showLibrarySpot(FIRST_SPOT, 'page');
      setEntering(true);
    }
    onShow();
  };
  // A click on Assets may precede the space index. Leave explicit navigation and drops alone.
  React.useLayoutEffect(() => {
    if (!entering || (shown && !ready && !failed)) return;
    setEntering(false);
    if (!shown || failed || !sameSpot(librarySpot('page'), FIRST_SPOT)) return;
    const [id] = placed(scope.spaces.map(space => space.id), files);
    if (id && id !== scope.active.id) void changeSpace({ action: 'switch', id }).catch(() => sayError(spaceText('failed')));
  }, [entering, shown, ready, failed, scope, files, spaceText]);
  return (
    <div ref={hub} className={styles.hub} data-lit={current || undefined} data-open={open || undefined} data-own-keys=""
      onKeyDown={(event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        if (event.key === 'ArrowLeft') {
          if (open) setOpen(false);
        } else if (!open) setOpen(true);
        else document.getElementById(listId)?.querySelector<HTMLButtonElement>('button')?.focus();
      }}>
      {!tools && <LeftDrops within={hub} onExpand={() => setOpen(true)} onShow={() => { if (!shown) onShow(); }} />}
      <Button type="button" className={styles.hubName} data-navigation-page={page}
        aria-expanded={open} aria-controls={listId}
        aria-current={current ? 'page' : undefined}
        onClick={enter}>
        {!tools && <LibraryIcon />}<span>{name}</span>
      </Button>
    </div>
  );
}

export function ToolsList({ open, listId, current, onSelect }: {
  open: boolean;
  listId: string;
  current: LibraryKind | null;
  onSelect: (tool: (typeof TOOL_KINDS)[number]) => void;
}) {
  const t = useT();
  const at = TOOL_KINDS.findIndex(tool => tool === current);
  return (
    <Unfold id={listId} open={open} inert={!open}>
      <nav className={styles.list} aria-label={t('desktopNavigation.libToolsHead')} data-tools-list="" data-own-keys=""
        onKeyDown={event => {
          if (event.altKey || event.metaKey || event.ctrlKey) return;
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            event.currentTarget.closest('[data-project-navigator]')?.querySelector<HTMLButtonElement>('[data-library-tools]')?.focus();
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const rows = [...event.currentTarget.querySelectorAll('button')];
            rows[rows.indexOf(event.target as HTMLButtonElement) + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
          }
        }}>
        {TOOL_KINDS.map((tool, index) => (
          <div key={tool} className={styles.group} data-way={index === at ? 'here' : index < at ? 'past' : undefined}>
            <div className={styles.heading} data-lit={current === tool || undefined}>
              <button type="button" className={styles.rowName} data-tool-kind={tool}
                aria-current={current === tool ? 'page' : undefined} onClick={() => onSelect(tool)}>
                <KindMark kind={tool} size={16} /><span>{t('libraryKinds.' + tool)}</span>
              </button>
            </div>
          </div>
        ))}
      </nav>
    </Unfold>
  );
}

export function LibraryList({ open, listId, shown, onShow }: Branch) {
  const t = useT();
  const spaceText = useSpaceText();
  const labels = { files: spaceText('spaces'), subjects: t('libraryKinds.role'), materials: t('desktopNavigation.materials') };
  const spot = useLibrarySpot('page');
  const lost = useLibraryAway();
  const current = shown ? assetSection(spot.kind) : null;
  const subjects = useSubjectSections();
  const [collapsed, setCollapsed] = React.useState<Partial<Record<AssetSection, boolean>>>({});
  const fold = (id: AssetSection, value: boolean) => setCollapsed(previous => ({ ...previous, [id]: value }));

  React.useLayoutEffect(() => { if (open) setCollapsed({}); }, [open]);

  // History can select an item in a group the user put away. Leave its siblings untouched.
  React.useLayoutEffect(() => { if (current) fold(current, false); }, [current]);

  const order = useAssetOrder();
  const groups = placed(GROUPS, order.groups);
  const kinds = { subjects: placed(SUBJECTS, order.subjects), materials: placed(MATERIALS, order.materials) };
  const sorting = useSorting<AssetList>(placeAssets);
  const rowOf = (list: AssetList, id: string) => ({ ...sorting.row(list, id), ...sorting.grip(list, id) });

  const go = (kind: LibraryRowKind, at = '') => {
    queryCell.set('', 'page');
    showLibrarySpot({ kind, at }, 'page');
    if (!shown) onShow();
  };
  const destination = (kind: (typeof MATERIALS)[number] | 'brand') => (
    <button key={kind} type="button" className={styles.child} data-asset-kind={kind} {...rowOf(kind === 'brand' ? 'subjects' : 'materials', kind)}
      aria-current={shown && spot.kind === kind ? 'page' : undefined} onClick={() => go(kind)}>
      <AssetMark name={kind} /><span>{t('libraryKinds.' + kind)}</span><Landing edge={sorting.edge(kind === 'brand' ? 'subjects' : 'materials', kind)} />
    </button>
  );
  const showSubjects = (type: string) => { subjects.select(type); if (!shown) onShow(); };
  /* The page shows no single thing of the group (every subject, what one starred): the group itself is where one is. */
  const whole = shown && ((spot.kind === 'role' && !subjects.current) || spot.kind === 'fav');
  const at = groups.findIndex((id) => id === current);
  return (
    <Unfold id={listId} open={open} inert={!open}>
      <div className={styles.list} role="navigation" aria-label={t('desktopNavigation.library')} data-library-list="" data-own-keys="" {...sorting.around}
        onKeyDown={event => {
          const target = event.target as HTMLElement;
          if (event.defaultPrevented || target.closest('dialog, input')) return;
          const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
          if (event.altKey && step && !event.metaKey && !event.ctrlKey) {
            const row = target.closest<HTMLElement>('[data-sort-row]');
            const list = row?.parentElement?.closest<HTMLElement>('[data-sort-list]');
            if (!row || !list) return;
            event.preventDefault();
            const ids = [...list.children].flatMap(one => (one instanceof HTMLElement && one.dataset.sortRow) || []);
            const next = stepped(ids, row.dataset.sortRow!, step);
            if (next) placeAssets(list.dataset.sortList as AssetList, next);
            /* moved, it may have let go of the keyboard */
            /* moved, it may have lost the keyboard; one who has gone on to another row by then keeps that one */
            requestAnimationFrame(() => { if (document.activeElement === document.body) target.focus(); });
            return;
          }
          const group = target.closest<HTMLElement>('[data-library-row]');
          const heading = group?.querySelector<HTMLButtonElement>('[data-asset-section]');
          if (!event.key.startsWith('Arrow') || event.altKey || event.metaKey || event.ctrlKey) return;
          event.preventDefault();
          // Tab reaches the row actions. The arrows skip them, including hidden ones.
          const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled])')].filter(row =>
            !row.closest('[inert], dialog') && row.tabIndex >= 0 && (row === target || !row.matches('[aria-haspopup], [data-rename-library]')));
          const section = heading?.dataset.assetSection as AssetSection | undefined;
          if (section && target === heading && event.key === 'ArrowLeft') {
            if (heading.ariaExpanded === 'true') fold(section, true);
            else event.currentTarget.closest('[data-project-navigator]')?.querySelector<HTMLButtonElement>('[data-navigation-page="library"]')?.focus();
          } else if (section && target === heading && event.key === 'ArrowRight') {
            if (heading.ariaExpanded !== 'true') fold(section, false);
            else group?.querySelector<HTMLElement>('[data-asset-items] button')?.focus();
          } else if (event.key === 'ArrowLeft') heading?.focus();
          else if (step) rows[rows.indexOf(target) + step]?.focus();
        }}>
        <div data-sort-list="groups" {...sorting.area('groups', groups)}>
        {groups.map((id, index) => {
          const { kind } = ASSET_SECTIONS.find(one => one.id === id)!;
          const unfolded = !collapsed[id];
          const controls = listId + '-' + id;
          const here = current === id && (whole || !unfolded);
          return (
            <section key={id} className={styles.group} data-library-row={kind} {...sorting.row('groups', id)} data-way={index === at ? 'here' : index < at ? 'past' : undefined}>
              <Landing edge={sorting.edge('groups', id)} />
              <div className={styles.heading} data-lit={here || undefined}>
                <h3 {...sorting.grip('groups', id)}>
                  <button type="button" className={styles.rowName} data-library-kind={kind} data-asset-section={id}
                    aria-controls={controls} aria-expanded={unfolded} aria-current={here ? 'page' : undefined} onClick={() => fold(id, unfolded)}>
                    <AssetMark name={id} /><span>{labels[id]}</span>
                    {id === 'files' && lost ? <small>{t(diskOf(lost) ? 'libraryKinds.away' : 'libraryKinds.lost')}</small> : null}
                  </button>
                </h3>
                {id === 'files' && !lost ? <NewFileLibrary className={styles.create} onCreated={() => { fold('files', false); go('files'); }} /> : null}
              </div>
              <Unfold id={controls} open={unfolded} inert={!unfolded}>
                {id === 'files' ? <FileLibraries active={current === 'files'} onSelect={() => go('files')} order={order.files} sorting={sorting} />
                  : <div className={styles.items} data-asset-items="" data-sort-list={id} {...sorting.area(id, kinds[id])}>
                    {id === 'materials' ? kinds.materials.map(destination)
                      : kinds.subjects.map(type => {
                        if (type === 'brand') return destination(type);
                        return <button key={type} className={styles.child} type="button" data-asset-subject={type} {...rowOf('subjects', type)}
                          aria-current={shown && spot.kind === 'role' && subjects.current === type ? 'page' : undefined} onClick={() => showSubjects(type)}>
                          <AssetMark name={type} /><span>{subjects.items.find(one => one.id === type)?.label}</span><Landing edge={sorting.edge('subjects', type)} />
                        </button>;
                      })}
                  </div>}
              </Unfold>
            </section>
          );
        })}
        </div>
      </div>
    </Unfold>
  );
}

/** Folders, tags and smart folders belong to the open library. */
function FileLibraries({ active, onSelect, order, sorting }: {
  active: boolean;
  onSelect: () => void;
  order: readonly string[] | undefined;
  sorting: ReturnType<typeof useSorting<AssetList>>;
}) {
  const { scope, failed } = useFileSpaces();
  const t = useSpaceText();
  const [switching, setSwitching] = React.useState(false);
  const { nameOf, taken, rename, renaming, error, setError } = useSpaceNaming();
  const [naming, setNaming] = React.useState<string | null>(null);
  const busy = switching || renaming;
  const visit = async (id: string) => {
    if (busy) return;
    setError('');
    if (scope.active.id === id) { onSelect(); return; }
    setSwitching(true);
    try {
      await changeSpace({ action: 'switch', id });
      onSelect();
    } catch { setError(t('failed')); }
    finally { setSwitching(false); }
  };
  const ids = placed(scope.spaces.map(({ id }) => id), order);
  return <div className={styles.items} data-asset-items="" data-sort-list="files" {...sorting.area('files', ids)}>
    {ids.map(id => {
      const library = scope.spaces.find(one => one.id === id)!;
      const name = nameOf(library);
      const current = active && scope.active.id === library.id ? 'page' : undefined;
      /* its mark and its words stay where they were */
      if (naming === library.id) return <div key={library.id} className={styles.library} {...sorting.row('files', library.id)}>
        <div className={styles.naming} aria-current={current}>
          <AssetMark name="library" />
          <InlineName value={name} label={t('name')} maxLength={80} check={next => taken(next, library.id)}
            onCancel={() => setNaming(null)} onDone={next => { setNaming(null); void rename(library.id, next); }} />
        </div>
      </div>;
      return <div key={library.id} className={styles.library} {...sorting.row('files', library.id)}>
        <Landing edge={sorting.edge('files', library.id)} />
        <button type="button" className={styles.child} data-file-library={library.id} {...sorting.grip('files', library.id)}
          title={name} aria-current={current}
          onClick={() => void visit(library.id)} disabled={busy}>
          <AssetMark name="library" /><span>{name}</span>
        </button>
        {!failed && <button type="button" className={styles.rename} data-rename-library={library.id} disabled={busy}
          title={t('rename')} aria-label={t('rename') + ' · ' + name} onClick={() => { setError(''); setNaming(library.id); }}>
          <Pencil size={13} strokeWidth={1.7} aria-hidden />
        </button>}
      </div>;
    })}
    {failed && <button type="button" className={styles.retry} onClick={() => void reloadSpaces()}>{t('failed')} · {t('retry')}</button>}
    {error && <div className={styles.retry} role="alert">{error}</div>}
  </div>;
}

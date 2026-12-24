import React from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, Columns3, Copy, LayoutGrid, List, Plus, Settings, SlidersHorizontal, Star } from 'lucide-react';
import { FileImportSettings, FileImportSources, type FileImportProps } from './FileImport';
import { useT } from '@/i18n';
import { FILE_COLORS, type FileColor } from '@/lib/file-colors';
import type { LibraryRule } from '@/lib/library-meta';
import { MEDIA_FILTERS, MEDIA_SORTS, type MediaSort } from '../MediaPool';
import { SidePageSearch, ZOOM_KEY } from '../SidePage';

export type FileLayout = 'gallery' | 'grid';
type View = FileLayout | 'list';
const icons = { gallery: Columns3, grid: LayoutGrid, list: List };
export function initialLayout(): FileLayout {
  try { return localStorage.getItem('openfilm.files.layout') === 'grid' ? 'grid' : 'gallery'; }
  catch { return 'gallery'; }
}

interface FileControlsProps {
  search: React.Ref<HTMLInputElement>;
  query: string;
  setQuery: (value: string) => void;
  tags: { name: string; count: number }[];
  filters: LibraryRule;
  setRule: (rule: Partial<LibraryRule>) => void;
  clear: () => void;
  activeFilters: number;
  spot: string;
  choose: (place: string) => void;
  view: View;
  changeView: (next: View) => void;
  sort: MediaSort;
  descending: boolean;
  setSort: (key: MediaSort, desc?: boolean) => void;
  zoom: number;
  setZoom: (value: number) => void;
  imports: FileImportProps;
  showImport: boolean;
  hasFiles: boolean;
  active: boolean;
}

function Filters({ filters, setRule, tags, clear, activeFilters }: FileControlsProps) {
  const t = useT();
  const names = t('desktopNavigation.libColors').split('|');
  const shapes = { landscape: t('desktopNavigation.libLandscape'), portrait: t('desktopNavigation.libPortrait'), square: t('desktopNavigation.libSquare') };
  const lengths = { short: t('desktopNavigation.libShort'), medium: t('desktopNavigation.libMedium'), long: t('desktopNavigation.libLong') };
  const selected = filters.tags ?? [];
  const visual = !filters.kind || ['image', 'video'].includes(filters.kind);
  return <>
    <div className="file-option-heading">{t('desktopNavigation.libKind')}
      {activeFilters > 0 && <button type="button" onClick={clear}>{t('desktopNavigation.libClearFilters')}</button>}
    </div>
    <div className="file-options-row">
      {MEDIA_FILTERS.map(kind => kind !== 'all' && <button type="button" key={kind} aria-pressed={kind === filters.kind}
        onClick={() => setRule(kind === filters.kind ? { kind: undefined } : {
          kind, color: kind === 'image' ? filters.color : undefined,
          orientation: kind === 'image' || kind === 'video' ? filters.orientation : undefined,
          duration: kind === 'video' || kind === 'audio' ? filters.duration : undefined,
        })}>{t(`media.filter_${kind}`)}</button>)}
    </div>
    {(!filters.kind || filters.kind === 'image') && <>
      <div className="file-option-heading">{t('desktopNavigation.libColor')}</div>
      <div className="file-palette">
        {(Object.keys(FILE_COLORS) as FileColor[]).map((color, i) => <button type="button" key={color} data-file-color={color}
          style={{ backgroundColor: FILE_COLORS[color] }} title={names[i]} aria-label={names[i]} aria-pressed={color === filters.color}
          onClick={() => setRule({ color: color === filters.color ? undefined : color, duration: undefined })}>
          {color === filters.color && <Check size={13} strokeWidth={3} />}
        </button>)}
      </div>
    </>}
    {visual && <>
      <div className="file-option-heading">{t('desktopNavigation.libFilterShape')}</div>
      <div className="file-options-row">
        {(['landscape', 'portrait', 'square'] as const).map(key => <button type="button" key={key} aria-pressed={key === filters.orientation}
          onClick={() => setRule({ orientation: filters.orientation === key ? undefined : key })}>{shapes[key]}</button>)}
      </div>
    </>}
    {!filters.color && (!filters.kind || ['video','audio'].includes(filters.kind)) && <>
      <div className="file-option-heading">{t('desktopNavigation.libFilterLength')}</div>
      <div className="file-options-row">
        {(['short', 'medium', 'long'] as const).map(key => <button type="button" key={key} aria-pressed={key === filters.duration}
          onClick={() => setRule({ duration: filters.duration === key ? undefined : key })}>{lengths[key]}</button>)}
      </div>
    </>}
    <div className="file-rating-filter">
      <div className="file-option-heading">{t('desktopNavigation.libFilterRating')}</div>
      {[1,2,3,4,5].map(n => {
        const label = t('desktopNavigation.libFilterAtLeast').replace('{n}', String(n));
        return <button type="button" key={n} title={label} aria-label={label} aria-pressed={filters.minRating === n}
          onClick={() => setRule({ minRating: n === filters.minRating ? undefined : n })}>
          <Star strokeWidth={1.6} size={16} fill={n <= (filters.minRating ?? 0) ? 'currentColor' : 'none'} />
        </button>;
      })}
    </div>
    {tags.length > 0 && <>
      <div className="file-option-heading">{t('desktopNavigation.libTags')}</div>
      <div className="file-options-row file-tags">
        {tags.map(({ name, count }) => <button type="button" key={name} aria-pressed={selected.includes(name)}
          onClick={() => setRule({ tags: selected.includes(name) ? selected.filter(s => s !== name) : [...selected, name] })}>
          {name} <small>{count}</small>
        </button>)}
      </div>
    </>}
  </>;
}

function Zoom({ zoom, setZoom }: Pick<FileControlsProps, 'zoom' | 'setZoom'>) {
  const t = useT();
  return <input type="range" data-files-zoom="" aria-label={t('desktopNavigation.libThumbSize')} title={t('desktopNavigation.libThumbSize')}
    style={{ '--level': ((zoom - 96) / 224 * 100) + '%' } as React.CSSProperties}
    min={96} max={320} step={2} value={zoom} onChange={e => setZoom(e.target.valueAsNumber)} onDoubleClick={() => setZoom(180)} />;
}

function Views({ view, changeView, sort, setSort, descending, zoom, setZoom, spot, choose, close }: FileControlsProps & { close: () => void }) {
  const t = useT();
  const labels = { gallery: t('desktopNavigation.libGallery'), grid: t('desktopNavigation.libGrid'), list: t('desktopNavigation.libList') };
  return <>
    <div className="file-layout-options">
      {(['gallery','grid','list'] as const).map(key => {
        const Icon = icons[key];
        return <button type="button" key={key} data-file-view={key} aria-pressed={view === key}
          onClick={() => changeView(key)}><Icon size={17} strokeWidth={1.7} />{labels[key]}</button>;
      })}
    </div>
    {view !== 'list' && <label className="file-zoom">{t('desktopNavigation.libThumbSize')}
      <Zoom zoom={zoom} setZoom={setZoom} />
    </label>}
    <div className="file-option-heading">{t('desktopNavigation.libSortLabel')}</div>
    {MEDIA_SORTS.map(key => <button type="button" className="file-sort" key={key} aria-pressed={sort === key}
      onClick={() => setSort(key, sort === key ? !descending : undefined)}>
      {t(`media.sort_${key}`)}
      {sort === key && (descending ? <ArrowDown size={14} aria-label={t('desktopNavigation.libDescending')} /> :
        <ArrowUp size={14} aria-label={t('desktopNavigation.libAscending')} />)}
    </button>)}
    {spot !== 'duplicates' && <button type="button" className="file-sort file-dupes"
      onClick={() => { close(); choose('duplicates'); }}><Copy size={14} />{t('desktopNavigation.libDuplicates')}</button>}
  </>;
}

export function FileControls(props: FileControlsProps) {
  const t = useT();
  const [panel, setPanel] = React.useState<'filter' | 'view' | 'import' | 'settings' | null>(null);
  const menu = panel === 'import' || panel === 'settings';
  const button = React.useRef<HTMLButtonElement | null>(null);
  const popup = React.useRef<HTMLDivElement>(null);
  const { active, spot, view, activeFilters } = props;
  React.useEffect(() => setPanel(null), [active, spot]);
  React.useLayoutEffect(() => {
    if (panel === 'import' && !props.showImport) setPanel(null);
    else if (menu) {
      const initial = panel === 'settings' ? '[aria-checked=true]' : '[data-import-source=files]';
      popup.current?.querySelector<HTMLButtonElement>(initial)?.focus({ preventScroll: true });
    }
  }, [panel, menu, props.showImport]);
  React.useEffect(() => {
    if (!panel) return;
    const dismiss = (e: PointerEvent) => {
      if (!popup.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setPanel(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setPanel(null);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [panel]);
  const label = {
    filter: t('desktopNavigation.libFilter'), view: t('desktopNavigation.libView'),
    import: t('desktopNavigation.libImport'), settings: t('desktopNavigation.libImportWays'),
  };
  const closeMenu = () => {
    setPanel(null);
    button.current?.focus({ preventScroll: true });
  };
  const menuKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') { closeMenu(); return; }
    const rows = Array.from(e.currentTarget.querySelectorAll('button'));
    const i = rows.indexOf(e.target as HTMLButtonElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
      : e.key === 'ArrowDown' ? (i + 1) % rows.length
      : e.key === 'ArrowUp' ? (i + rows.length - 1) % rows.length : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    rows[next]?.focus();
  };
  const toggle = (key: keyof typeof label) => ({
    title: label[key], 'aria-label': label[key], 'aria-expanded': panel === key,
    'aria-haspopup': key === 'import' || key === 'settings' ? 'menu' as const : 'dialog' as const,
    onClick(e: React.MouseEvent<HTMLButtonElement>) {
      button.current = e.currentTarget;
      setPanel(panel === key ? null : key);
    },
  });
  const Icon = icons[view];
  const imports = props.imports;
  const managingTags = spot === 'tags';
  return (
    <div className="file-utilities">
      {!managingTags && props.hasFiles && view !== 'list' && <Zoom zoom={props.zoom} setZoom={props.setZoom} />}
      <div className="file-find">
        <SidePageSearch inputRef={props.search} value={props.query} onChange={props.setQuery}
          placeholder={managingTags ? t('desktopNavigation.libSearchKind').replace('{name}', t('desktopNavigation.libTags')) : t('desktopNavigation.libFileSearch')} shortcut={ZOOM_KEY + ' F'} />
        {!managingTags && <button type="button" data-library-filter={activeFilters} {...toggle('filter')}><SlidersHorizontal size={15} strokeWidth={1.75} /></button>}
      </div>
      {!managingTags && <button type="button" data-files-view={view} {...toggle('view')}><Icon size={17} strokeWidth={1.7} /><ChevronDown size={13} /></button>}
      {props.showImport && <button type="button" className="file-import" data-library-import="" {...toggle('import')}>
        <Plus size={16} strokeWidth={2} /><span>{t('desktopNavigation.libImport')}</span>
      </button>}
      <button type="button" className="files-command" data-library-import-settings="" {...toggle('settings')}>
        <Settings size={16} strokeWidth={1.7} aria-hidden />
      </button>
      {panel && <div ref={popup} role={menu ? 'menu' : 'dialog'} className={menu ? 'of-menu' : undefined}
        aria-label={label[panel]} data-file-options={panel} onKeyDown={menu ? menuKeys : undefined}
        onBlur={e => {
          if (menu && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== button.current) setPanel(null);
        }}>
        {panel === 'import' && <FileImportSources menu pick={folder => { closeMenu(); imports.pick(folder); }} />}
        {panel === 'settings' && <FileImportSettings mode={imports.mode} setMode={mode => { imports.setMode(mode); closeMenu(); }} />}
        {panel === 'filter' && <Filters {...props} />}
        {panel === 'view' && <Views {...props} close={() => setPanel(null)} />}
      </div>}
    </div>
  );
}

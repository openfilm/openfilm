/**
 * Picking a font in the inspector.
 *
 * The menu has "In this project" first (the families the project's pages declare with @font-face, and the ones the
 * page in hand names), then the recent picks, then every font installed here by script — the CJK groups first when
 * the layer's text is CJK. **Each row is set in its own face** (a project font through its own files), a CJK font
 * whose name is in Latin letters with a small sample of its script beside it.
 *
 * Hovering a row or moving through the rows with ↑/↓ shows that family on the picture; Esc, a click elsewhere or
 * closing without a pick takes it back; Enter or a click keeps it (one change). Typing filters by name and alias and
 * highlights the best match; ↑/↓/Enter work from the search box. Only a family in the lists can be picked: a name
 * typed that no font has would draw the words in a fallback, not in it.
 *
 * A family the page cannot draw (not installed, not declared for the page) shows in the field with a warning.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, ChevronDown } from 'lucide-react';

import { useT } from 'openfilm/studio/react';
import { CJK_TEXT, fontMenu, knownAvailable, rowFontFamily, sampleOf, type FontRow, type SectionId } from '../lib/font-menu';
import { familyRenders, readRecentFonts, rememberRecentFont, useInstalledFonts, useProjectFonts } from '../lib/use-fonts';
import { Tooltip } from 'openfilm/studio/ui';

const SECTION_LABEL: Record<SectionId, string> = {
  project: 'plugin.cut.inspector.fontGroupProject',
  recent: 'plugin.cut.inspector.fontGroupRecent',
  'zh-CN': 'plugin.cut.inspector.fontGroupZh',
  'ja-JP': 'plugin.cut.inspector.fontGroupJa',
  'ko-KR': 'plugin.cut.inspector.fontGroupKo',
  latin: 'plugin.cut.inspector.fontGroupLatin',
};

export function FontFamilyPicker({
  label,
  value,
  sample,
  missing,
  placeholder,
  onPreview,
  onRevert,
  onCommit,
  className,
}: {
  label: string;
  value: string;
  /** Shown when there is no `value` (several families: "Mixed"). */
  placeholder?: string;
  /** The selected layer's text: decides whether the CJK groups come first. */
  sample: string;
  /** The page cannot draw `value`: the field warns. */
  missing?: boolean;
  /** Shows a family on the picture, nothing written. */
  onPreview: (family: string) => void;
  /** Takes the preview back off the picture. */
  onRevert: () => void;
  onCommit: (family: string) => void;
  className: string;
}) {
  const t = useT();
  const installed = useInstalledFonts();
  const { fonts: project, page } = useProjectFonts();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const [recent, setRecent] = React.useState<string[]>([]);
  const anchor = React.useRef<HTMLButtonElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  /* the layer's family when the menu opened: the stage reports a previewed family as the layer's own */
  const origin = React.useRef(value);
  /* the family shown on the picture now (null: the layer's own) */
  const previewing = React.useRef<string | null>(null);
  /* the highlight moved by the keys: scroll it into view (a hovered row is in view already) */
  const keyed = React.useRef(false);
  const [at, setAt] = React.useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);

  const place = React.useCallback(() => {
    const box = anchor.current?.getBoundingClientRect();
    if (!box) return;
    const below = window.innerHeight - box.bottom - 12;
    const above = box.top - 12;
    /* below when there is room for a good part of it, else on the roomier side; never past the window */
    const down = below >= 320 || below >= above;
    const maxHeight = Math.max(160, Math.min(460, down ? below : above));
    const top = down ? box.bottom + 4 : box.top - 4 - maxHeight;
    const width = Math.max(box.width, 260);
    setAt({ left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)), top, width, maxHeight });
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  const sections = React.useMemo(
    () => fontMenu({ installed: installed ?? [], project, page, recent, query, cjkFirst: CJK_TEXT.test(sample) }),
    [installed, project, page, recent, query, sample],
  );
  const rows = React.useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const options = React.useMemo(() => rows.map((r) => r.family), [rows]);

  /* typing: the best match highlighted (not shown on the picture: that is for the hand on a row, or the arrows) */
  React.useEffect(() => { setActive(0); keyed.current = true; }, [query]);
  React.useEffect(() => {
    if (!open) return;
    /* open on the current family */
    setRecent(readRecentFonts());
    const i = rows.findIndex((r) => r.family === origin.current);
    setActive(i >= 0 ? i : 0);
    keyed.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  React.useEffect(() => {
    if (!open || !keyed.current) return;
    keyed.current = false;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open, at]);

  const show = (family: string | undefined) => {
    if (!family || family === origin.current) {
      if (previewing.current != null) { previewing.current = null; onRevert(); }
      return;
    }
    if (previewing.current === family) return;
    previewing.current = family;
    onPreview(family);
  };
  const close = () => {
    setOpen(false);
    setQuery('');
    if (previewing.current != null) { previewing.current = null; onRevert(); }
  };
  const pick = (family: string) => {
    setOpen(false);
    setQuery('');
    const was = previewing.current;
    previewing.current = null;
    if (!family || family === origin.current) { if (was != null) onRevert(); return; }
    setRecent(rememberRecentFont(family));
    onCommit(family);
  };
  const move = (by: number) => {
    if (!options.length) return;
    const next = Math.max(0, Math.min(options.length - 1, active + by));
    keyed.current = true;
    setActive(next);
    show(options[next]);
  };

  /* the project's families the page cannot draw: marked in the menu as the field marks one */
  const unavailable = (family: string) => {
    if (installed == null) return false;
    const known = knownAvailable(family, installed, project, page);
    return known == null ? !familyRenders(family) : !known;
  };

  let index = -1;
  const rowOf = (row: FontRow, section: SectionId) => {
    index += 1;
    const i = index;
    const glyph = sampleOf(row);
    const current = row.family === origin.current;
    const gone = section === 'project' && unavailable(row.family);
    return (
      <button
        key={`${section}:${row.family}`}
        type="button"
        role="option"
        aria-selected={i === active}
        data-index={i}
        onPointerEnter={() => { setActive(i); show(row.family); }}
        onClick={() => pick(row.family)}
        /* a line of the popup menu, as tall as its face needs */
        data-active={i === active ? '' : undefined}
        className="of-menu-item py-1"
      >
        <span
          className={`min-w-0 flex-1 truncate ${row.elsewhere ? 'text-[var(--menu-muted)]' : ''}`}
          style={{ fontFamily: rowFontFamily(row) }}
        >
          {row.family}
        </span>
        {gone ? <AlertTriangle size={11} className="shrink-0 text-[var(--warn)]" aria-label={t('plugin.cut.inspector.fontMissing')} /> : null}
        {row.elsewhere ? <span className="of-menu-hint">{t('plugin.cut.inspector.fontElsewhere')}</span> : null}
        {glyph ? (
          <span aria-hidden className="of-menu-hint" style={{ fontFamily: rowFontFamily(row) }}>{glyph}</span>
        ) : null}
        {/* the tick on the face in use; its room kept on the others, so the samples line up */}
        <Check aria-hidden className={current ? undefined : 'invisible'} />
      </button>
    );
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (open) { close(); return; }
          origin.current = value;
          setOpen(true);
        }}
        className={`${className} cursor-default text-left`}
      >
        <span className="w-2 shrink-0" />
        <span
          className={`min-w-0 flex-1 truncate text-[11px] ${missing || (!value && placeholder) ? 'text-[var(--text-muted)]' : 'text-[var(--text)]'}`}
          style={value ? { fontFamily: rowFontFamily({ family: value, project: project.some((f) => f.family === value) }) } : undefined}
        >
          {value || placeholder || '—'}
        </span>
        {missing ? (
          <Tooltip label={t('plugin.cut.inspector.fontMissing')}>
            <span className="mr-1 flex shrink-0 items-center text-[var(--warn)]" aria-label={t('plugin.cut.inspector.fontMissing')} role="img">
              <AlertTriangle size={12} aria-hidden />
            </span>
          </Tooltip>
        ) : null}
        <ChevronDown size={12} className="mr-1.5 shrink-0 text-[var(--text-faint)]" aria-hidden />
      </button>
      {open && at && typeof document !== 'undefined' ? createPortal(
        /* drawn on body, yet part of the inspector: the stage sees data-film-inspector and does not take a click or
           Esc here as "clicked elsewhere, drop the selection" */
        <div data-film-inspector="">
          <div className="fixed inset-0 z-[10150]" onPointerDown={close} aria-hidden />
          {/* the popup menu (globals.css .of-menu): the search across its top, the lines inset under it, each set in
              its own face at its own height */}
          <div
            role="dialog"
            aria-label={label}
            className="of-menu fixed z-[10151] flex flex-col overflow-hidden p-0"
            style={{ left: at.left, top: at.top, width: at.width, maxHeight: at.maxHeight }}
          >
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('plugin.cut.inspector.fontSearch')}
              aria-label={t('plugin.cut.inspector.fontSearch')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
                else if (e.key === 'Enter') { e.preventDefault(); const f = options[active]; if (f) pick(f); }
                /* close the menu only: bubbling up, the stage would take it as "deselect" */
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
              }}
              className="h-8 shrink-0 border-b !border-[var(--menu-line)] bg-transparent px-[calc(var(--menu-pad)+var(--menu-row-px))] text-[var(--menu-text)] outline-none placeholder:text-[var(--menu-muted)]"
            />
            <div
              ref={listRef}
              role="listbox"
              className="min-h-0 flex-1 overflow-y-auto p-[var(--menu-pad)]"
              /* the hand left the rows: the picture shows the layer's own font again */
              onPointerLeave={() => show(undefined)}
            >
              {installed == null && !rows.length ? (
                <p className="of-menu-header">{t('plugin.cut.inspector.fontLoading')}</p>
              ) : null}
              {sections.map((s) => (
                <div key={s.id} role="group" aria-label={t(SECTION_LABEL[s.id])}>
                  <div className="of-menu-header">{t(SECTION_LABEL[s.id])}</div>
                  {s.rows.map((row) => rowOf(row, s.id))}
                </div>
              ))}
              {installed != null && !options.length ? (
                <p className="of-menu-header">{t('plugin.cut.inspector.fontNone')}</p>
              ) : null}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}

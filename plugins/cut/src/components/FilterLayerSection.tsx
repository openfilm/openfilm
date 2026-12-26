/**
 * A filter of the library on a track of its own (lib/library isFilterLayer): which filter it is and how strongly it
 * grades every layer under it, 0–100. Its strength is the grade's amount in the clip's `backdrop-filter` (lib/grade),
 * painted on the picture while dragged and written when let go.
 */
import { useLanguage, useLibraryIndex, useOwnFilter, useT } from 'openfilm/studio/react';
import { filterNamed, gradeFilter, gradeOf } from '@openfilm/film/page';
import { nameOf } from 'openfilm/studio';
import { Section, SliderField } from './inspector-fields';

const BACKDROP = /(^|;)\s*backdrop-filter\s*:\s*([^;]*)/i;

/** The clip's style with its backdrop-filter set to `value`. */
export function withBackdrop(css: string, value: string): string {
  const rest = css.replace(BACKDROP, '$1').split(';').map((s) => s.trim()).filter(Boolean);
  return [`backdrop-filter: ${value}`, ...rest].join('; ');
}

export function FilterLayerSection({ css, onPreview, onCommit }: {
  /** the clip's style as written */
  css: string;
  /** a style shown on the picture for now (null: as written) */
  onPreview: (css: string | null) => void;
  onCommit: (css: string) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex();
  const graded = gradeOf(BACKDROP.exec(css)?.[2]?.trim());
  /* one of the person's own is in no index: read from its file */
  const own = useOwnFilter(graded?.id);
  const item = graded ? filterNamed(graded.id, index?.items ?? []) ?? own : null;
  const at = (n: number) => (item?.grade ? withBackdrop(css, gradeFilter(item.id, item.grade, n / 100)) : null);
  return (
    <Section id="filter-layer" title={item ? nameOf(item.name, lang) : t('plugin.cut.filterLayer.title')}>
      <SliderField
        label={t('plugin.cut.filterLayer.strength')}
        value={graded ? Math.round(graded.amount * 100) : undefined}
        min={0}
        max={100}
        neutral={100}
        unit="%"
        disabled={!item?.grade}
        onPreview={(n) => onPreview(at(n))}
        onRevert={() => onPreview(null)}
        onCommit={(n) => { const next = at(n); if (next) onCommit(next); }}
      />
    </Section>
  );
}

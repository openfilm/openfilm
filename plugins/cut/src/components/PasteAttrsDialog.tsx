import React from 'react';
import { createPortal } from 'react-dom';
import { useT } from 'openfilm/studio/react';
import { groupsOf, type AttrGroup, type CopiedAttrs } from '../lib/clip-attrs';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';

/** What the copy has, in parts, each in this order. */
const PARTS: readonly { title: string; groups: readonly AttrGroup[] }[] = [
  { title: 'plugin.cut.clipAttrs.picture', groups: ['place', 'keys', 'crop', 'frame', 'blend', 'mask'] },
  { title: 'plugin.cut.clipAttrs.effects', groups: ['motion', 'color', 'cutout', 'beauty', 'quality', 'speed'] },
  { title: 'plugin.cut.clipAttrs.words', groups: ['text', 'textMotion'] },
  { title: 'plugin.cut.clipAttrs.sound', groups: ['volume', 'audio', 'fade'] },
];

/** What was unticked the last time stays so; how fast a clip plays moves what follows it, so it is ticked by hand. */
const KEPT = 'openfilm.cut.pasteAttrs.off';
function leftOut(): Set<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? 'null');
    if (Array.isArray(kept)) return new Set(kept.filter((g): g is string => typeof g === 'string'));
  } catch { /* nothing kept that can be read */ }
  return new Set(['speed']);
}

/**
 * Paste attributes (⌘⇧V): what the copied clip has, in parts — its picture, its effects, its words when it is a line of
 * them, its sound — each ticked, untick what should stay (a part's own box: all of it). Enter pastes, Esc backs out.
 */
type PasteOptions = {
  onPaste: (groups: ReadonlySet<AttrGroup>) => void;
  onSelectColor?: () => void;
  onCancel: () => void;
};
export function PasteAttrsDialog({ attrs, ...rest }: PasteOptions & { attrs: CopiedAttrs | null }) {
  return attrs && typeof document !== 'undefined' ? <Dialog attrs={attrs} {...rest} /> : null;
}

function Dialog({ attrs, onPaste, onSelectColor, onCancel }: PasteOptions & { attrs: CopiedAttrs }) {
  const t = useT();
  const offered = React.useMemo(() => groupsOf(attrs), [attrs]);
  const [picked, setPicked] = React.useState<ReadonlySet<AttrGroup>>(() => {
    const off = leftOut();
    // Pasting an empty grade clears the target's color keyframes. Always ask for that explicitly.
    if (attrs.color?.plain) off.add('color');
    return new Set(offered.filter((g) => !off.has(g)));
  });
  const pasteRef = React.useRef<HTMLButtonElement>(null);
  const cancelRef = React.useRef(onCancel);
  cancelRef.current = onCancel;
  React.useEffect(() => {
    pasteRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); cancelRef.current(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const parts = PARTS.map((p) => ({ ...p, groups: p.groups.filter((g) => offered.includes(g)) })).filter((p) => p.groups.length);
  const put = (groups: readonly AttrGroup[], on: boolean) => setPicked((now) => {
    const next = new Set(now);
    for (const g of groups) if (on) next.add(g); else next.delete(g);
    return next;
  });
  const paste = () => {
    const off = leftOut();
    for (const g of offered) {
      if (g === 'color' && attrs.color?.plain) continue;
      if (picked.has(g)) off.delete(g); else off.add(g);
    }
    try { localStorage.setItem(KEPT, JSON.stringify([...off])); } catch { /* kept for this time only */ }
    onPaste(picked);
  };

  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onClick={onCancel}>
      <div className="w-full max-w-[380px]" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('plugin.cut.clipAttrs.title')}>
        <Card title={t('plugin.cut.clipAttrs.title')} onClose={onCancel}>
          <div className="mt-2 flex max-h-[min(60vh,560px)] flex-col gap-3.5 overflow-y-auto">
            {parts.map(({ title, groups }) => {
              const on = groups.filter((g) => picked.has(g)).length;
              return (
                <div key={title} role="group" aria-label={t(title)} className="flex flex-col gap-1.5">
                  <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--text)]">
                    <input type="checkbox" checked={on === groups.length} data-attr-part={title.split('.').pop()} onChange={() => put(groups, on !== groups.length)}
                      ref={(el) => { if (el) el.indeterminate = on > 0 && on < groups.length; }} />
                    {t(title)}
                  </label>
                  {groups.map((g) => (
                    <label key={g} className="flex cursor-pointer items-start gap-2 pl-[21px] text-[12.5px] leading-[1.45] text-[var(--text-muted)]">
                      <input type="checkbox" className="mt-[2.5px] shrink-0" checked={picked.has(g)} onChange={() => put([g], !picked.has(g))} data-attr-group={g} />
                      {t(`plugin.cut.clipAttrs.${g}`)}
                    </label>
                  ))}
                  {groups.includes('color') && onSelectColor ? (
                    <button type="button" data-attr-selective-color="" onClick={onSelectColor}
                      className="ml-[21px] self-start text-[12px] text-[var(--accent)] hover:underline">
                      {t('plugin.cut.history.stepSelectiveColorPaste')}…
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
          <CardActions>
            <CardButton weight="quiet" onClick={onCancel}>{t('plugin.cut.confirm.cancel')}</CardButton>
            <CardButton ref={pasteRef} weight="primary" disabled={!picked.size} onClick={paste}>{t('plugin.cut.clipAttrs.paste')}</CardButton>
          </CardActions>
        </Card>
      </div>
    </div>,
    document.body,
  );
}

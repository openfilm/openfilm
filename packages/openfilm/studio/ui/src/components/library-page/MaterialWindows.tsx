/** The windows of one's own materials, over the Library's page and beside a film (menu.tsx draws them once): one is made, one is given to the Community. In the look of the window of all the tools. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from 'lucide-react';
import { useT } from '@/i18n';
import panel from '../chat-home/ToolsPanel.module.css';
import bits from '../chat-home/tools/bits.module.css';
import css from './material.module.css';
import { materialCell, type MaterialWindow } from './material-cells';
import { MaterialNew } from './MaterialNew';
import { MaterialDone, MaterialForm, MaterialPick } from './MaterialPublish';
import { showPart } from './parted';
import type { Thing } from './things';

export function MaterialWindows() {
  const open = materialCell.use();
  return open ? <Opened key={open.what} open={open} /> : null;
}

function Opened({ open }: { open: MaterialWindow }) {
  const t = useT();
  const close = () => materialCell.set(null);
  const [picked, setPicked] = React.useState<Thing | undefined>(open.what === 'publish' ? open.thing : undefined);
  const [sent, setSent] = React.useState<{ name: string; listed: boolean } | null>(null);
  /* picked here, and not what it was opened for: a step back */
  const back = open.what === 'publish' && !open.thing && picked && !sent ? () => setPicked(undefined) : null;
  const holder = React.useRef<HTMLDivElement>(null);
  const latest = React.useRef({ close, back });
  latest.current = { close, back };
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!holder.current?.contains(document.activeElement)) holder.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      (latest.current.back ?? latest.current.close)();
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.({ preventScroll: true }); };
  }, []);
  const title = t(open.what === 'make' ? 'homeTools.createWith' : 'homeTools.toCommunity');
  return createPortal(
    <div className={panel.shade} onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }} onDragOver={(event) => event.stopPropagation()} onDrop={(event) => event.stopPropagation()}>
      <div ref={holder} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`${panel.panel} ${css.panel}`} data-small={open.what === 'make' ? '' : undefined} data-material-window={open.what} style={{ outline: 0 }}>
        <main>
          <header>
            {back ? <button type="button" className={panel.back} onClick={back}><ChevronLeft strokeWidth={1.8} aria-hidden />{title}</button> : <h2 style={{ fontSize: 17, lineHeight: '26px' }}>{title}</h2>}
            <button type="button" className={bits.icon} data-material-close="" aria-label={t('chatHome.close')} onClick={close}><X strokeWidth={1.8} aria-hidden /></button>
          </header>
          <div className={css.in}>
            {open.what === 'make' ? <MaterialNew key={open.kind} kind={open.kind} onBegun={close} />
              : sent && picked ? <MaterialDone thing={picked} name={sent.name} listed={sent.listed} onMore={() => { showPart(open.kind, 'mine'); close(); }} />
                : picked ? <MaterialForm key={picked.key} kind={open.kind} thing={picked} onSent={(name, listed) => setSent({ name, listed })} />
                  : <MaterialPick kind={open.kind} onPick={setPicked} />}
          </div>
        </main>
      </div>
    </div>,
    document.body,
  );
}

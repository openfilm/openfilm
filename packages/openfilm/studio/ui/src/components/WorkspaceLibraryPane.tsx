import React from 'react';
import { studioHost, workspaceOrigin } from '@/lib/host';
import { useT } from '@/i18n';
import type { LibraryDock } from '@/lib/workspaces';
import type { DockRect } from '@/lib/workspace-dock';
import styles from './WorkspaceLibraryPane.module.css';

/** The library keeps its original UI. Layout tools belong to the workspace editor, never to this panel. */
export function WorkspaceLibraryPane({ open, dock, side, rect, children, free = false, onResize }: {
  open: boolean; dock: LibraryDock; rect: DockRect; children: React.ReactNode; free?: boolean;
  /** in the chat's column: the side of the window it is on (its line is toward the work) */
  side?: 'left' | 'right';
  onResize: (size: { assetsWidth?: number; libraryHeight?: number }) => void;
}) {
  const t=useT();
  const [visited,setVisited]=React.useState(open);
  React.useEffect(()=>{if(open)setVisited(true);},[open]);
  const drag=React.useRef<{x:number;y:number;size:number}|null>(null);
  /* docked at the bottom, or above the chat (`top`, sized from its foot): a height; beside the work: a width */
  const bottom=dock==='bottom',top=dock==='top',tall=bottom||top,size=tall?rect.height:rect.width;
  const set=(size:number)=>onResize(tall?{libraryHeight:Math.max(160,size)}:{assetsWidth:Math.max(220,size)});
  return <aside hidden={!open} inert={!open} data-workspace-library={dock} data-side={side} data-workspace-root={!studioHost?.conversations && rect.top === workspaceOrigin().top ? '' : undefined} aria-label={t('desktopNavigation.library')} className={styles.pane} style={rect}>
    <div className={styles.content}>{open||visited?children:null}</div>
    {!free&&dock!=='chat'?<div role="separator" aria-label={t('layout.resizeLibrary')} aria-orientation={tall?'horizontal':'vertical'} aria-valuenow={Math.round(size)} tabIndex={0}
      className={`workspace-resize-handle ${styles.seam} ${bottom?styles.top:top?styles.bottom:dock==='right'?styles.left:styles.right}`}
      onPointerDown={event=>{if(event.button!==0)return;event.preventDefault();event.currentTarget.setPointerCapture(event.pointerId);drag.current={x:event.clientX,y:event.clientY,size};}}
      onPointerMove={event=>{const start=drag.current;if(start)set(start.size+(bottom?start.y-event.clientY:top?event.clientY-start.y:dock==='right'?start.x-event.clientX:event.clientX-start.x));}}
      onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{if(drag.current)set(drag.current.size);drag.current=null;}}
      onDoubleClick={()=>set(tall?280:320)}
      onKeyDown={event=>{const grow=event.key===(bottom?'ArrowUp':top?'ArrowDown':dock==='right'?'ArrowLeft':'ArrowRight'),shrink=event.key===(bottom?'ArrowDown':top?'ArrowUp':dock==='right'?'ArrowRight':'ArrowLeft');if(!grow&&!shrink)return;event.preventDefault();set(size+(grow?1:-1)*(event.shiftKey?48:16));}}/>:null}
  </aside>;
}

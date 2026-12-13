import { centerOf, type ArrangementSpec, type WorkspaceLayout } from '@/lib/workspaces';
import { workspacePreviewFrames, type BlockRoom, type DrawnBlock } from '@/lib/workspace-preview';
import type { DockPanel, DockRect } from '@/lib/workspace-dock';

/** What a panel is drawn as: the main block as a picture, one above or below it as a timeline, another as a panel of lines. */
type Look = 'timeline' | 'viewer' | 'panel';

/**
 * An arrangement drawn small, as the window would show the workbench's own blocks (`sizes`: as their workbenches draw
 * them in a room); the chat's column and the library are the app's, the same in every preset, and not drawn. Each panel
 * a rounded tile in the text's colour, faint: the main block with a picture in it, a block below or above it with two
 * clips, another with a few lines. Sized by `u`, a hundredth of the drawing's width, so every preview reads alike.
 */
export function WorkspacePreview({layout,spec,viewport,hasChat,sizes,className}:{layout:WorkspaceLayout;spec:ArrangementSpec;viewport:{width:number;height:number};hasChat:boolean;sizes:(layout:WorkspaceLayout,room:BlockRoom)=>Readonly<Record<string,DrawnBlock>>;className?:string}) {
  const frames=workspacePreviewFrames(layout,spec,viewport,{hasChat,sizes:room=>sizes(layout,room)});
  const panels=(Object.entries(frames) as [DockPanel,DockRect][]).filter(([panel,r])=>panel!=='chat'&&panel!=='library'&&r.width>0&&r.height>0);
  if(!panels.length)return <svg data-workspace-preview className={className} aria-hidden/>;
  const x0=Math.min(...panels.map(([,r])=>r.left)),y0=Math.min(...panels.map(([,r])=>r.top));
  const width=Math.max(...panels.map(([,r])=>r.left+r.width))-x0,height=Math.max(...panels.map(([,r])=>r.top+r.height))-y0;
  const u=width/100,gap=u*1.3,round=u*2.2;
  const center=centerOf(spec)?.key;
  const look=(panel:DockPanel):Look=>panel===center?'viewer':['top','bottom'].includes(layout.blocks[panel]?.edge??'')?'timeline':'panel';
  return <svg data-workspace-preview viewBox={`${x0} ${y0} ${width} ${height}`} preserveAspectRatio="xMidYMid meet" className={className} aria-hidden>
    {panels.map(([panel,r])=>{
      const tile={left:r.left+gap/2,top:r.top+gap/2,width:Math.max(0,r.width-gap),height:Math.max(0,r.height-gap)};
      return <g key={panel} data-preview-panel={panel}>
        <rect x={tile.left} y={tile.top} width={tile.width} height={tile.height} rx={round} fill="currentColor" fillOpacity={look(panel)==='viewer'?.06:.11}/>
        <Content look={look(panel)} rect={tile} u={u}/>
      </g>;
    })}
  </svg>;
}

function Content({look,rect:r,u}:{look:Look;rect:DockRect;u:number}) {
  const pad=Math.min(u*4,r.width*.14,r.height*.14);
  const w=Math.max(0,r.width-2*pad),h=Math.max(0,r.height-2*pad);
  const x=r.left+pad,y=r.top+pad;
  if(look==='viewer'){
    /* a picture in its middle, as large as the panel leaves room for: 16:9, or 9:16 in a column taller than wide (a
       vertical film's) */
    const ratio=r.height>r.width?9/16:16/9;
    const pw=Math.min(w*.86,h*.8*ratio),ph=pw/ratio;
    const px=r.left+(r.width-pw)/2,py=r.top+(r.height-ph)/2,m=Math.min(pw,ph);
    return <g>
      <rect x={px} y={py} width={pw} height={ph} rx={u*1.2} fill="currentColor" fillOpacity=".16"/>
      <path d={`M${px+pw/2-m*.09} ${py+ph/2-m*.13}l${m*.22} ${m*.13}l-${m*.22} ${m*.13}z`} fill="currentColor" fillOpacity=".5"/>
    </g>;
  }
  if(look==='timeline'){
    /* two tracks of clips: the picture's, then the sound's */
    const bar=Math.min(u*4.2,h*.3),start=x+Math.min(u*4,w*.06);
    return <g>
      <rect x={start} y={y+h*.5-bar-u*.6} width={Math.max(0,w*.78)} height={bar} rx={bar*.3} fill="#9b7bd0" fillOpacity=".85"/>
      <rect x={start} y={y+h*.5+u*.6} width={Math.max(0,w*.62)} height={bar} rx={bar*.3} fill="var(--accent)" fillOpacity=".75"/>
    </g>;
  }
  /* a few lines of fields */
  const line=Math.min(u*1.6,h*.08),step=Math.min(u*5.2,h*.2);
  return <g fill="currentColor" fillOpacity=".3">
    {[.55,.85,.7,.45].map((f,i)=>y+i*step+line<=y+h?<rect key={i} x={x} y={y+i*step} width={w*f} height={line} rx={line/2}/>:null)}
  </g>;
}

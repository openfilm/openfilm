import { playerControls, playerStyle } from './screening-controls';

// Shared by the web theater and the sandboxed Studio preview. The caller supplies only bundled or same-origin artwork.
const brush = 'M17 12H37Q40 12 40 15V27Q40 29 38.5 30.5L31 37V88Q31 92 27 92Q23 92 23 88V37L15.5 30.5Q14 29 14 27V15Q14 12 17 12Z';
export const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 6 84 92" fill="currentColor" aria-hidden="true"><mask id="gap" maskUnits="userSpaceOnUse" width="100" height="100"><rect width="100" height="100" fill="white"/><path d="${brush}" stroke="black" stroke-width="7" stroke-linejoin="round" fill="black"/></mask><g mask="url(#gap)"><rect x="22" y="12" width="64" height="20" rx="5"/><rect x="25" y="44" width="47" height="19" rx="5"/></g><path d="${brush}"/></svg>`;
export const icon = (path: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;

const laurel = `<svg viewBox="0 0 38 58" aria-hidden="true" fill="currentColor">
<path d="M35 56Q-2 40 15 7Q1 40 35 56" />
<path d="M13 14Q11 7 20 1Q20 10 13 14M10 23Q6 19 6 9Q12 16 10 23M10 25Q11 16 20 13Q18 20 10 25
 M9 32Q2 30 1 19Q9 25 9 32M11 33Q10 26 18 21Q17 28 11 33M14 41Q5 40 1 30Q12 34 14 41M15 41Q12 35 19 28Q19 37 15 41
 M22 48Q11 50 5 41Q17 42 22 48M23 48Q17 42 21 35Q26 42 23 48M34 54Q25 59 14 51Q26 50 34 54M33 53Q25 50 26 41Q33 46 33 53"/>
</svg>`;
export const edition = (id: string) => `<div class="tag">${laurel}<div><b>2027</b><span id="${id}"></span></div>${laurel}</div>`;

export const stageStyle = `
*{box-sizing:border-box}
[hidden]{display:none!important}
:root{color-scheme:dark;--paper:#220e0c;--ink:#fff4e1;--red:#ffd39b;--gold:#ffdaaa;--text:#fff2e0;--hairline:#ffe2bb4a;
 --serif:Georgia,"Songti SC","STSong","Noto Serif CJK SC","Noto Serif SC","Source Han Serif SC",serif;
 --edge:clamp(22px,4.7vw,96px);--top:max(clamp(20px,4svh,56px),env(safe-area-inset-top));
 --bottom:max(12px,env(safe-area-inset-bottom));--left:max(var(--edge),env(safe-area-inset-left));--right:max(var(--edge),env(safe-area-inset-right))}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif}
button,input,a{font:inherit;color:inherit;-webkit-tap-highlight-color:transparent}
button,a{display:inline-flex;align-items:center;justify-content:center;gap:8px;cursor:pointer;border:none;background:none;
 text-decoration:none;font-weight:500;padding:0;transition:background-color .2s,color .2s,transform .2s}
button:disabled{cursor:wait}button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #de7d45;outline-offset:3px}
svg{flex-shrink:0}
main{position:relative;isolation:isolate}
header,footer,.brand,.mark,.line,.center,.tag,.tools{display:flex;align-items:center}
header,footer{position:absolute;z-index:3;left:0;right:0;justify-content:space-between;gap:10px;
 padding-inline:var(--left) var(--right);pointer-events:none}
header{top:var(--top);min-height:44px}.brand{text-shadow:0 1px 8px #23050066}
.brand{gap:16px}.mark{font-size:clamp(21px,1.85vw,30px);font-weight:600;letter-spacing:-.05em;gap:6px}
.mark svg{width:1em;height:1.1em}
#kind{padding-left:16px;border-left:1px solid var(--hairline);font-size:clamp(14px,1.18vw,18px);line-height:1.2;letter-spacing:.1em}
#offer,footer a{pointer-events:auto;flex-shrink:0}
.primary,.quiet{border-radius:40px;min-height:44px;padding:0 21px;line-height:1.25}
.quiet{border:1px solid var(--hairline);background:#1b0c0c40}
.primary{color:#341507;background:linear-gradient(110deg,#fff4da,#ffda9f);font-weight:600;box-shadow:0 4px 10px #92472c1f}
footer{bottom:var(--bottom);color:#ecd6bd;font-size:14px}
.line{gap:7px}.line svg{width:16px;height:16px}.line:has(#hint:empty){visibility:hidden}
footer a{min-height:44px;font-size:15px}footer a svg{width:17px;height:17px}
#room{position:relative;isolation:isolate;overflow:hidden}
#screen{position:relative;background:var(--paper);isolation:isolate;z-index:1;transition:opacity .26s}
#screen,#end{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;
 min-height:100vh;min-height:100svh;min-height:100dvh;padding:calc(var(--top) + 10svh) 14% calc(var(--bottom) + 22svh)}
.sky,.sky img,#screen:before{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.sky{z-index:-2;overflow:hidden}
.sky img{object-fit:fill;color:transparent;transition:opacity .36s}
#screen:before{content:"";z-index:-1;background:linear-gradient(#10050661,transparent 22% 70%,#090304aa 100%)}
.center{flex-direction:column;align-items:center;min-width:0;max-width:100%}
.tag{color:var(--gold);font-size:clamp(12px,1.05vw,18px);margin-bottom:clamp(20px,3.6svh,42px);gap:10px}
.tag>div{display:grid;gap:5px;justify-items:center}
.tag b{font:italic 1.55em/1 Georgia,serif;letter-spacing:.12em;padding-left:.12em}
.tag span{font-weight:500;line-height:1.3;letter-spacing:.27em;padding-left:.27em}
.tag svg{height:3.8em}.tag svg:last-child{transform:scaleX(-1)}
h1,h2,p{margin:0;overflow-wrap:anywhere;max-width:100%}
h1,h2{font:600 clamp(43px,min(7.4vw,10.5svh),112px)/1.24 var(--serif);letter-spacing:.005em;text-wrap:balance;text-shadow:0 4px 24px #1b02073b}
h1:lang(zh){letter-spacing:.065em;padding-left:.065em}
h1:lang(en){font-size:clamp(38px,min(5.6vw,8svh),86px)}
#recipient.long{font-size:clamp(22px,2.7vw,42px);letter-spacing:.02em;line-height:1.4;max-width:min(18em,100%)}
#message{white-space:pre-wrap;max-width:min(32em,100%);font-size:clamp(16px,min(1.6vw,2.95svh),25px);line-height:1.7;
 letter-spacing:.045em;color:#fae2c9;text-wrap:pretty;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#message:not(:empty){margin-top:clamp(15px,2.4svh,27px)}
#message.full{display:block;max-height:27vh;max-height:27svh;overflow-y:auto;overscroll-behavior:contain}
#readNote{min-height:40px;color:var(--red);text-decoration:underline;text-underline-offset:4px}
#readNote:not([hidden])+#play{margin-top:12px}
#play{margin-top:clamp(30px,5.7svh,62px);min-height:clamp(52px,6.7svh,70px);padding-inline:clamp(30px,2.55vw,46px);
 font-size:clamp(16px,1.25vw,21px);letter-spacing:.06em;gap:.75em}
#play:before{content:"";width:.8em;height:.95em;clip-path:polygon(5% 0,100% 50%,5% 100%);background:currentColor}
#play:disabled:before,.spinner{display:inline-block;width:18px;height:18px;border-radius:50%;background:none;clip-path:none;
 border:2px solid currentColor;border-right-color:transparent;animation:spin .9s linear infinite}
#source{display:block;color:var(--red);margin-top:12px;overflow-wrap:anywhere;max-width:100%}
#wait{gap:16px;color:var(--red)}#wait .spinner{width:26px;height:26px}
#status{font-size:16px;line-height:1.7;max-width:26em;color:var(--ink)}
#film{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:contain;background:#060606;color-scheme:dark}
#backCover{position:fixed;top:var(--top);left:var(--left);z-index:4;color:#fff;min-height:44px;padding:0 16px;
 border:1px solid #ffffff42;border-radius:26px;background:#191919b8;backdrop-filter:blur(12px)}
#backCover svg{width:18px}
html:not(.watching) main:has(#backCover:not([hidden])) .brand{visibility:hidden}
main:has(#backCover:not([hidden])) header{position:fixed}
#room.showing + footer{display:none}
main:has(#end:not([hidden])) #offer{display:none}
main:has(.showing) #offer{background:#191919b8;backdrop-filter:blur(12px);color:#fff;border-color:#ffffff42}
#room.showing{height:100vh;height:100dvh;background:#070707}
#room.showing #screen{position:absolute;inset:0;opacity:0;pointer-events:none}
#room.showing:has(#end:not([hidden])) #screen{opacity:1;min-height:0;height:100%;padding:0}
#room.showing:has(#end:not([hidden])) .center{visibility:hidden}
#buffer{position:absolute;z-index:2;top:48%;left:50%;transform:translate(-50%,-50%);background:#171717e8;color:white;
 display:flex;gap:10px;align-items:center;justify-content:center;padding:12px 17px;border-radius:22px;max-width:94%;width:max-content}
#room:not(.showing) #buffer{top:auto;bottom:calc(var(--bottom) + 49px);transform:translateX(-50%);font-size:14px;padding:7px 14px}
#room:not(.showing) #buffer .spinner{display:none}
#room:not(.showing):has(#buffer:not([hidden])) #screen{padding-bottom:max(22svh,calc(var(--bottom) + 112px))}
#buffer button{text-decoration:underline;text-underline-offset:4px;min-height:34px}
#end{position:absolute;inset:0;z-index:2}
#end .tools{margin-top:clamp(18px,4svh,44px);justify-content:center}
#end a{min-height:44px;color:var(--red);gap:4px;padding-inline:4px}
#end h2{font-size:clamp(32px,3.5vw,62px)}
.tools{gap:12px;justify-content:center;flex-wrap:wrap}
@media(hover:hover){
 .quiet:hover{background:#ffffff20}#backCover:hover,main:has(.showing) #offer:hover{background:#181818}
 .primary:hover{filter:brightness(1.07);transform:translateY(-2px)}a:hover{color:var(--red);text-decoration:underline;text-underline-offset:5px}
}
button:active{transform:scale(.97)}
@media(orientation:portrait){
 #screen,#end{padding:calc(var(--top) + 11svh) 9% calc(22svh + var(--bottom))}
 h1{font-size:clamp(40px,12.5vw,85px)}
 h1:lang(en){font-size:clamp(32px,8.3vw,68px)}
 #message{font-size:clamp(17px,3.3vw,24px)}
 #end h2{font-size:clamp(27px,5.7vw,50px)}
}
@media(max-width:650px){
 :root{--edge:18px;--top:max(12px,env(safe-area-inset-top));--bottom:max(6px,env(safe-area-inset-bottom))}
 .brand{gap:10px}.mark{font-size:19px;gap:4px}.mark svg{width:19px}
 .brand #kind{font-size:13px;padding-left:10px;letter-spacing:.05em}
 .brand:lang(en) #kind{font-size:12px;letter-spacing:0}
 .quiet{padding-inline:13px}#offer{font-size:13px;gap:6px;min-height:42px}#offer svg{width:16px}
 #backCover{font-size:14px;gap:5px;padding-inline:12px}
 .tag{margin-bottom:17px;font-size:14px}.tag:lang(en){font-size:11px;letter-spacing:.09em}
 #recipient.long{font-size:clamp(19px,5.6vw,26px)}
 #play{font-size:16px;min-height:50px;margin-top:25px}
 #message:not(:empty){margin-top:12px}#message{letter-spacing:.03em}
 #screen,#end{padding-inline:9%}
 #end .tools{max-width:330px}#end a svg{width:16px}#end .tools a{flex-basis:100%}
 footer{gap:6px;font-size:12px}footer a{font-size:13px;gap:4px}.line{gap:5px}.line svg{width:14px}
 .tools{gap:8px}.tools>*{padding:0 12px;font-size:14px}
}
@media(max-width:370px){.brand:lang(en) #kind{display:none}.line:lang(en){gap:3px;font-size:11px}footer a:lang(en){font-size:12px}}
@media(max-height:650px){
 .tag{margin-bottom:11px}#message:not(:empty){margin-top:9px}
 #play{margin-top:19px;min-height:46px}
}
@media(max-height:520px) and (orientation:landscape){
 :root{--top:max(8px,env(safe-area-inset-top));--bottom:max(2px,env(safe-area-inset-bottom))}
 header,footer{font-size:12px}footer a{font-size:13px}.mark{font-size:17px}#kind{font-size:12px}
 #offer,#backCover{font-size:13px;padding-inline:13px}
 #screen,#end{padding:58px 12% 20svh}
 h1,#recipient:lang(en){font-size:clamp(28px,8.7svh,41px)}#recipient.long{font-size:18px}
 #message:not(:empty){font-size:14px;margin-top:7px;line-height:1.5}
 #play{margin-top:17px;min-height:44px;font-size:15px;padding-inline:24px}
 #room:not(.showing):has(#buffer:not([hidden])) #play{visibility:hidden;height:0;min-height:0;margin:0}
 .tag{margin-bottom:10px;font-size:10px;gap:6px}.tag>div{gap:3px}
 #end h2{font-size:24px}#end .tools{gap:5px;margin-top:10px}#end .tools>*{min-height:40px;padding:0 10px;font-size:13px}
}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes settle{from{opacity:.12;transform:translateY(6px)}to{opacity:1;transform:none}}
#gift,#lock,#end{animation:settle .34s ease-out both}
${playerStyle}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`;
const playAgain = icon('M3 12a9 9 0 1 1 3 7M3 5v7h7');
export const arrow = icon('M5 19 18 6M7 6h11v11');
export function stage({ wide, tall, actions = '', gate = '', destination = '' }: { wide: string; tall: string; actions?: string; gate?: string; destination?: string }) {
  const make = (id: string) => `<a id="${id}" ${destination ? 'href="' + destination + '" target="_blank" rel="noopener noreferrer"' : 'aria-disabled="true"'}><span id="${id}Label"></span>${arrow}</a>`;
  return `<main>
<header><div class="brand"><span class="mark">${logo}OpenFilm</span><span id="kind"></span></div>${actions}</header>
<div id="room">
  <button type="button" id="backCover" hidden>${icon('M15.5 4.5L8 12l7.5 7.5')}<span id="backLabel"></span></button>
  <video id="film" hidden tabindex="-1" playsinline webkit-playsinline preload="none"></video>
  <div id="screen">
    <picture class="sky" aria-hidden="true"><source media="(orientation: portrait)" srcset="${tall}"><img alt="" src="${wide}" decoding="async" fetchpriority="high"></picture>
    <div id="wait" class="center" role="status"><span id="spin" class="spinner"></span><p id="status"></p><button id="again" class="quiet" hidden></button></div>
    ${gate}
    <section class="center" id="gift" hidden>
      ${edition('premiere')}
      <h1 dir="auto" id="recipient"></h1><p dir="auto" id="message"></p><button id="readNote" aria-controls="message" aria-expanded="false" hidden></button>
      <button class="primary" id="play" type="button"></button><small id="source" hidden></small>
    </section>
  </div>
  ${playerControls}
  <div id="buffer" role="status" hidden><span class="spinner"></span><span id="bufferText"></span><button id="reconnect" hidden></button></div>
  <div id="end" hidden>${edition('closing')}<h2 id="finale"></h2><div class="tools">
    <button id="replay" class="quiet">${playAgain}<span id="replayLabel"></span></button>${actions ? '<button id="passOn" class="quiet"></button>' : ''}${make('makeAnother')}
  </div></div>
</div>
<footer><span class="line">${icon('M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3')}<span id="hint"></span></span>${make('make')}</footer>
</main>`;
}

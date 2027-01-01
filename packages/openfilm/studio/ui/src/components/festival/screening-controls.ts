// Identical markup in the private page and the script-free Studio frame.
const glyph = (path: string, fill = false) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${fill ? 1 : 1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const jump = (forward: boolean) => `<button type="button" id="${forward ? 'forward' : 'rewind'}" class="jump">
  ${glyph('M3 10a9.3 9.3 0 1 0 6.5-6L4 7M4 2v5h5')}<span aria-hidden="true" id="${forward ? 'nextStep' : 'prevStep'}"></span>
</button>`;
const speeds = [2, 1.75, 1.5, 1.25, 1, 0.75, 0.5];
export const playerControls = `<div id="playerBar" hidden dir="ltr" role="group">
  <div id="timeRail">
    <div class="track"><div id="loaded"></div><div id="played"></div><span id="pin"></span></div>
    <input type="range" min="0" max="100" value="0" step="any" id="seek">
    <span hidden id="scrubTime" aria-hidden="true"></span>
  </div>
  <div class="panel">
    <div id="transport">
      <button type="button" id="togglePlay" aria-keyshortcuts="Space K">
        ${glyph('M6 4.2Q6 2.9 7.3 3.6L20.4 11Q22 12 20.4 13L7.3 20.4Q6 21.1 6 19.8Z', true)}
        ${glyph('M5.2 4h4.3v16H5.2zM14.5 4h4.3v16h-4.3z', true)}
      </button>
      ${jump(false)}${jump(true)}
    </div>
    <div id="sound">
      <button id="mute" type="button" aria-keyshortcuts="M">
        ${glyph('M2.5 9h4L12 4v16l-5.5-5h-4ZM16 9q2.6 3 0 6M19 5.5q6 6.5 0 13')}
        ${glyph('M2.5 9h4L12 4v16l-5.5-5h-4ZM16 9l6 6m0-6-6 6')}
      </button>
      <div id="volumeRail"><div class="track"><div></div></div>
        <input type="range" min="0" max="1" step="0.01" value="1" id="volume">
      </div>
    </div>
    <div id="readout"><span id="elapsed">0:00</span><span aria-hidden="true">/</span><span id="duration">0:00</span></div>
    <div class="playOptions">
      <button type="button" id="rate" aria-haspopup="menu" aria-expanded="false" aria-controls="rates">1.0×</button>
      <div id="rates" role="menu" hidden>
        <div id="ratesLabel"></div>${speeds.map(speed => `<button type="button" role="menuitemradio" tabindex="-1" value="${speed}">${speed.toFixed((speed * 10) % 1 ? 2 : 1)}×${glyph('M4 13l5 5L20 6')}</button>`).join('')}
      </div>
      <button type="button" id="pip" hidden>${glyph('M20.8 9V5H3v14h6M12 12h10v8H12ZM6 8l3 3M6 11h3V8')}</button>
      <button type="button" id="full" aria-keyshortcuts="F" hidden>
        ${glyph('M3 9V4h6m6 0h6v5m0 6v5h-6m-6 0H3v-5')}
        ${glyph('M9 4v5H3m18 0h-6V4m0 16v-5h6M3 15h6v5')}
      </button>
    </div>
  </div>
  <div hidden id="feedback" role="status"></div>
</div>`;

export const playerStyle = `
/* Keep the film uncropped. Chrome sits over the image and never changes its layout. */
.watching{--inset:clamp(24px,3.2vw,68px);--pl:max(var(--inset),env(safe-area-inset-left));--pr:max(var(--inset),env(safe-area-inset-right));
 --pt:max(clamp(12px,2.4vh,30px),env(safe-area-inset-top));--pb:max(clamp(12px,2.5vh,34px),env(safe-area-inset-bottom));--accent:#ffcf8d}
.watching #film{background:#000;cursor:pointer;touch-action:manipulation;outline:none}
.watching main header,.watching #backCover,#playerBar{transition:opacity .24s;user-select:none;-webkit-user-select:none;color:#fff}
.watching main header{position:fixed;inset:0 0 auto;padding:var(--pt) var(--pr) 50px var(--pl);
 display:grid;grid-template-columns:1fr auto 1fr;justify-items:center;text-shadow:0 1px 6px #0007}
.watching #room:before{content:"";position:absolute;inset:0 0 auto;pointer-events:none;z-index:1;height:calc(var(--pt) + 104px);
 background:linear-gradient(#000b,transparent);transition:opacity .24s}
.watching.idle #room:before{opacity:0}
.watching main header .brand{grid-column:2;visibility:visible;opacity:.9}
.watching header .mark{font-size:19px;letter-spacing:-.05em;gap:4px}
.watching header .mark svg{width:17px}
.watching #kind{display:none}
.watching #backCover,.watching main #offer{min-height:44px;border:0;padding:0 9px;gap:9px;
 color:#fff;font-size:15px;line-height:1;font-weight:500;border-radius:10px;background:none;backdrop-filter:none;text-shadow:0 1px 6px #0006}
.watching #backCover{left:calc(var(--pl) - 12px);top:var(--pt)}
.watching main #offer{grid-column:3;justify-self:end;margin-right:-9px}
.watching #backCover svg{width:23px;height:23px}
.watching main #offer svg{width:20px;height:20px}
#playerBar{position:absolute;z-index:2;inset:auto 0 0;pointer-events:none;padding:72px var(--pr) var(--pb) var(--pl);
 background:linear-gradient(transparent,#0009 49%,#000c);font:500 14px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;
 font-variant-numeric:tabular-nums;text-shadow:0 1px 5px #0007;direction:ltr}
#playerBar .panel,#transport,#sound,.playOptions,#readout{display:flex;align-items:center}
#playerBar .panel,#timeRail,#transport,#playerBar button,#rates{pointer-events:auto}
#playerBar button{color:#fff;min-width:44px;height:44px;border-radius:10px;transition:background-color .16s;position:relative;touch-action:manipulation}
#playerBar svg{width:24px;height:24px;filter:drop-shadow(0 1px 2px #0003)}
#playerBar #togglePlay svg{width:25px;height:25px}
#playerBar button[aria-pressed=true] svg:first-child,#playerBar button[aria-pressed=false] svg:nth-child(2),
#playerBar #rates button:not([aria-checked=true]) svg{display:none}
#transport{margin-left:-10px;gap:3px}
#playerBar .jump svg{width:27px;height:27px}
#forward svg{transform:scaleX(-1)}
.jump span{position:absolute;top:52%;left:50%;transform:translate(-50%,-50%);font-size:9px;letter-spacing:-.035em;font-weight:600}
#sound{gap:1px;margin-left:10px}
#readout{margin-left:20px;gap:9px;white-space:nowrap;font-size:15px;letter-spacing:.02em}
#readout span:nth-child(2){opacity:.46}#duration{color:#d4d4d4}
.playOptions{position:relative;gap:6px;margin:0 -9px 0 auto}
#playerBar #rate{font-size:15px;padding:0 11px;font-weight:600;letter-spacing:.02em}
#playerBar button[aria-expanded=true]{background:#ffffff29}
#rates{position:absolute;right:0;bottom:calc(100% + 32px);padding:7px;width:154px;border:1px solid #ffffff24;border-radius:15px;
 background:#181819ed;backdrop-filter:blur(22px);box-shadow:0 8px 40px #0005;max-height:calc(100vh - 140px);max-height:calc(100dvh - 138px - var(--pb));overflow:auto;overscroll-behavior:contain}
#ratesLabel{padding:9px 12px 11px;color:#bebebe;font-size:12px}
#playerBar #rates button{padding:0 12px;justify-content:space-between;width:100%;height:38px;text-align:left;border-radius:7px;font-size:14px}
#playerBar #rates svg{width:16px;height:16px}
#playerBar #rates [aria-checked=true]{color:var(--accent);background:#ffcf8d15}
#timeRail,#volumeRail{height:32px;display:flex;align-items:center;position:relative;--head:0%;--track-size:4px}
#timeRail{margin-bottom:1px;cursor:pointer}
#volumeRail{width:clamp(58px,6.8vw,104px);--track-size:3px;--head:100%}
#playerBar .track{position:relative;width:100%;border-radius:10px;height:var(--track-size);transition:height .12s;background:#ffffff3a}
#playerBar .track>*{position:absolute;inset:0 auto 0 0;border-radius:inherit}
#loaded{background:#ffffff43}#played{width:var(--head);background:var(--accent)}
#playerBar #pin,#volumeRail .track:after{content:"";position:absolute;top:50%;left:var(--head);width:12px;height:12px;transform:translate(-50%,-50%);border-radius:50%;background:#fff;box-shadow:0 1px 5px #0005}
#playerBar #pin{width:13px;height:13px;transition:scale .16s}
#volumeRail .track div{width:var(--head);background:white}
#volumeRail .track:after{width:10px;height:10px}
#playerBar input[type=range]{position:absolute;inset:0;width:100%;height:100%;opacity:0;min-height:0;padding:0;margin:0;cursor:pointer;touch-action:none;border:0;appearance:none;-webkit-appearance:none}
#playerBar input::-webkit-slider-thumb{-webkit-appearance:none;width:1px;height:26px}
#playerBar input::-moz-range-thumb{width:1px;height:26px;border:none}
#playerBar :is(#timeRail,#volumeRail):has(input:focus-visible) .track{outline:2px solid #fff;outline-offset:4px}
#scrubTime,#feedback{background:#161618e8;border:1px solid #ffffff29;box-shadow:0 4px 16px #0003;pointer-events:none}
#scrubTime{position:absolute;bottom:calc(100% - 1px);padding:6px 10px;transform:translateX(-50%);border-radius:7px;font-size:13px}
#feedback{position:fixed;left:50%;top:25%;transform:translate(-50%,-50%);padding:9px 16px;border-radius:18px;max-width:85vw}
.watching #buffer{z-index:5;pointer-events:none;top:36%;background:#111c;font-size:14px}
.watching #buffer button{pointer-events:auto}
.watching.idle #film,.watching.idle #room{cursor:none}
.watching.idle main header,.watching.idle #backCover,.watching.idle #playerBar{opacity:0}
.watching.idle #backCover,.watching.idle main #offer,.watching.idle #playerBar *{pointer-events:none}
@media(hover:hover){
 .watching #backCover:hover,.watching main #offer:hover,#playerBar button:hover{background:#ffffff1f}
 #timeRail:hover .track,#timeRail.dragging .track{height:6px}
}
@media(max-width:760px),(pointer:coarse){
 .watching{--inset:20px;--pt:max(10px,env(safe-area-inset-top));--pb:max(12px,env(safe-area-inset-bottom))}
 .watching main header{padding-bottom:32px}
 .watching main .mark{font-size:16px}.watching header .mark svg{width:14px}
 .watching #backCover,.watching main #offer{font-size:14px;gap:4px}
 #playerBar{padding-top:43px}
 #volumeRail{display:none}
 #transport{position:fixed;inset:50% auto auto 50%;transform:translate(-50%,-50%);gap:clamp(16px,7vw,58px);margin:0;pointer-events:none}
 #playerBar #transport #togglePlay,#playerBar .jump{background:#10101277;backdrop-filter:blur(7px);border-radius:50%;width:48px;height:48px}
 #playerBar #transport #togglePlay{order:2;width:62px;height:62px;background:#13131594}
 #playerBar #transport #togglePlay svg{width:29px;height:29px}
 #forward{order:3}
 #readout{order:-1;margin:0;font-size:13px;gap:6px}
 #sound{margin-left:auto}
 .playOptions{gap:1px;margin-left:0}
 #playerBar #rate{font-size:14px;padding:0 8px}
 #timeRail{height:38px;margin:0;--track-size:4px}
 #playerBar #pin{width:14px;height:14px}
 #playerBar #rates button{height:44px}
 #feedback,.watching #buffer{top:30%}
 .watching #room:not(.portrait):not(.square) #playerBar{padding-bottom:max(var(--pb),min(6vh,46px))}
}
@media(max-width:480px){#playerBar #pip{display:none}.watching main header .brand:lang(en){visibility:hidden}}
@media(max-width:360px){.watching main header .brand{visibility:hidden}#readout{font-size:12px;gap:3px}}
/* On a tall phone, put transport in the empty space below a wide film. */
@media(max-aspect-ratio:3/4) and (min-height:540px) and (max-width:760px){
 .watching #room:not(.portrait):not(.square) #film{object-position:50% 41%;
   background:radial-gradient(ellipse at 50% 40%,#291c15 0%,#100e0c 45%,#060606 78%)}
 .watching #room:not(.portrait):not(.square) #playerBar{padding:0 var(--pr) max(var(--pb),5dvh) var(--pl);background:none}
 .watching #room:not(.portrait):not(.square) .panel{flex-wrap:wrap}
 .watching #room:not(.portrait):not(.square) #transport{order:3;position:static;transform:none;justify-content:center;
   width:100%;margin:clamp(5px,2.5dvh,32px) auto 0;gap:clamp(24px,9vw,60px)}
 .watching #room:not(.portrait):not(.square) #playerBar #transport #togglePlay{background:linear-gradient(120deg,#fff3db,#ffd199);color:#22160d;
   width:clamp(56px,8.5dvh,74px);height:clamp(56px,8.5dvh,74px);box-shadow:0 2px 20px #ffc68612}
 .watching #room:not(.portrait):not(.square) #playerBar #transport #togglePlay svg{filter:none}
 .watching #room:not(.portrait):not(.square) .jump{background:transparent}
 .watching #room:not(.portrait):not(.square) .jump svg{width:31px;height:31px}
 .watching #room:not(.portrait):not(.square) #timeRail{margin-bottom:-4px}
 .watching #room:not(.portrait):not(.square) #rates{bottom:calc(100% + 30px);max-height:calc(100dvh - 280px)}
}
@media(max-height:520px){
 .watching{--pb:max(3px,env(safe-area-inset-bottom));--pt:max(4px,env(safe-area-inset-top))}
 .watching #room:not(.portrait):not(.square) #playerBar{padding-bottom:var(--pb)}
 #timeRail{height:30px;margin:0}
 #playerBar{padding-top:22px}
 #rates{bottom:calc(100% + 24px)}#ratesLabel{display:none}
 #playerBar #rates button{height:35px}
 #feedback,.watching #buffer{top:24%;padding:7px 12px}
}
`;

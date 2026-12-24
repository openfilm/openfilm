// Drive the actual editor in a fresh browser context per case, without
// proxies, rendered previews, timeline substitutions or an HTTP disk cache.
import { resolve } from 'node:path';
import { launch, serve } from '../lib/host.mjs';
import { writeFileSync } from 'node:fs';

const [, , dir, out, ...cases] = process.argv;
if (!dir || !out) throw new Error('Expected a disposable project directory and a new JSON output path');
const site = await serve(resolve(dir), { everyPicture: false });
const results = {};
let browser;
try {
  browser = await launch();
  for (const kind of cases.length ? cases : ['play','drag','seek']) {
    const page = await browser.newPage({viewport:{width:2160,height:3840},serviceWorkers:'block'});
    const session = await page.context().newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.setCacheDisabled',{cacheDisabled:true});
    const decoders = new Set();
    session.on('Media.playerPropertiesChanged',({properties})=>{
      for (const {name,value} of properties) if (/^k(VideoDecoderName|IsPlatformVideoDecoder)$/.test(name)) decoders.add(name+'='+value);
    });
    await session.send('Media.enable');
    const urls = new Set(), errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if (r.request().resourceType()==='media' || /\.mov(?:[?#]|$)/i.test(r.url())) urls.add(new URL(r.url()).pathname);});
    await page.goto(site.url+'/film.html?film-missing=skip');
    await page.waitForFunction(()=>!!window.film);
    const result = await page.evaluate(async kind => {
      await window.film.ready;
      const editor = window.__filmEditor, {watch,stage} = editor;
      const clips = stage.clips().filter(c=>c.kind==='video' && !c.hidden && !c.disabled);
      if (!clips.length || clips.some(c=>!c.nw || !c.nh || c.missing)) throw new Error('Original videos unavailable');
      const now = window.filmHost.now;
      const end = Math.max(...clips.map(c=>c.end));
      const q = arr => {
        const a = arr.slice().sort((a,b)=>a-b);
        const pick = k=> +a[Math.max(0,Math.ceil(a.length*k)-1)].toFixed(2);
        return {p50:pick(.5),p95:pick(.95),max:pick(1)};
      };
      const next = () => new Promise(resolve=>requestAnimationFrame(resolve));
      const latencies = [], gaps = [], sizes = new Set(), counts = new Map();
      let atCut=0, hidden=0, dropped = 0, decoded = 0, late = 0, missing = 0, rendered = 0, overlap = 0;
      const sample = t => {
        for (const c of clips) {
          const v = c.el, active = c.at<=t && t<c.end;
          if (active && (!c.seen || v.error || v.readyState<2)) {
            missing++;
            if (c.end-t<.12) atCut++;
            if (!c.seen) hidden++;
          }
          if (active && v.videoWidth) sizes.add(v.videoWidth+'x'+v.videoHeight);
          const {totalVideoFrames:n,droppedVideoFrames:d} = v.getVideoPlaybackQuality();
          const prev = counts.get(v);
          if (prev && active) {
            dropped += d>=prev.d ? d-prev.d : d;
            decoded += n>=prev.n ? n-prev.n : n;
          }
          counts.set(v,{n,d});
        }
        if (editor.rendering()) rendered++;
      };
      await watch(.01);
      sample(.01);
      const start = now();
      let last = start;
      async function draw(t, at) {
        const ok = kind==='play' ? await watch(t,{now:t,rate:1}) : await watch(t,null,{scrub:true,moving:kind==='drag'});
        const finish = now();
        if (ok!==true) late++;
        gaps.push(finish-last);
        latencies.push(finish-at);
        last=finish;
        sample(t);
      }
      if (kind==='play') {
        while (true) {
          await next();
          const at=now(), t=(at-start)/1000;
          if (t>=end) break;
          await draw(t,at);
        }
      } else if (kind==='drag') {
        let pending, drawing;
        const drain=async()=>{
          while (pending) {
            const {t,at}=pending;
            pending=null;
            await draw(t,at);
          }
        };
        for (let i=0;i<240;i++) {
          await next();
          const t=(i<120 ? i+.5 : 239.5-i)*end/120;
          pending={t,at:now()};
          if (!drawing) drawing=drain().finally(()=>{drawing=null;});
          else { editor.prepareScrub(t); overlap++; }
        }
        await drawing;
      } else if (kind==='seek') {
        for (let i=0;i<80;i++) await draw(((i*37+5)%80+.5)*end/80,now());
      } else throw Error('Unknown case');
      return {end,clips:clips.length,sizes:[...sizes],draws:gaps.length,elapsedMs:Math.round(last-start),
        intervals:q(gaps),latency:q(latencies),overlap,late,missing,atCut,hidden,rendered,decoded,dropped};
    },kind);
    await page.close();
    const originals=[...urls].filter(p=>/\.mov$/i.test(p));
    if (!originals.length || result.rendered || errors.length) throw Error('Invalid preview '+JSON.stringify({originals,errors}).slice(0,480));
    results[kind]={...result,decoders:[...decoders],originals:originals.length};
    console.log(kind,JSON.stringify(results[kind]));
  }
  writeFileSync(out,JSON.stringify(results,null,2)+'\n',{flag:'wx'});
} finally { await browser?.close(); await site.close(); }

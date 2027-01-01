/* One inbox for the signed-in window, including its kept project pages. It is seen only while it
 * says that a badge has come: the badges themselves are on the person's own page. An event is only
 * a reason to read again. Neither a count nor a client-provided ID is an award. */
import { words } from './i18n/words.js';
import { kindFor, night, shimmer } from './light.js';

const valid = id => typeof id === 'string' && /^[a-z][a-z0-9]{0,25}$/.test(id);
const priority = [0, 1, 2, 6, 7, 4, 8, 3, 5];

export function inboxItems(data) {
  if (!Array.isArray(data?.cards) || !Array.isArray(data.badges)) throw Error('Missing inbox');
  const cards = new Map(data.cards.map(card => [card.id,card]));
  const items = new Map();
  for (const badge of data.badges) {
    const card = cards.get(badge?.id);
    if (!valid(badge?.id) || !Number.isFinite(Date.parse(badge.earnedAt)) ||
        !kindFor(card?.grade) || typeof card.en?.[0] !== 'string') continue;
    items.set(badge.id,{ badge,card });
  }
  return [...items.values()].sort((a,b) => priority[b.card.grade]-priority[a.card.grade]
    || Date.parse(b.badge.earnedAt)-Date.parse(a.badge.earnedAt));
}

export function noticeText(item, count, locale) {
  const t = words(locale);
  const { card } = item;
  const hidden = card.grade === 6;
  const title = hidden ? t.sealed : (card[t.lang] ?? card.en)[0];
  const grade = hidden ? t.found : t.earned.replace('{grade}',t.grades[card.grade]);
  return { title, grade: count > 1 ? grade+' · '+t.batch.replace('{n}',String(count)) : grade,
    thumbnail: hidden ? null : card.id+'-sm.webp' };
}

function tag(name, cls, ...children) {
  const el = document.createElement(name);
  el.className = 'of-inbox-'+cls;
  el.append(...children);
  return el;
}
function pressed(cls, action, ...children) {
  const b = tag('button',cls,...children);
  b.type = 'button';
  b.onclick = action;
  return b;
}

// Share only the receipt's notice state between project windows, never the artwork, title, rule or account.
const noticePrefix = 'openfilm.notified.';
async function stamp(scope, badge) {
  const text = [scope,badge.id,badge.earnedAt].join('/');
  if (!globalThis.crypto?.subtle) return null;
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return noticePrefix + Array.from(new Uint8Array(hash,0,16),v=>v.toString(16).padStart(2,'0')).join('');
}
function noticeState(key) {
  try { return key && localStorage.getItem(key); } catch { return null; }
}

function occupied() {
  if (document.hidden || !document.hasFocus() || document.fullscreenElement ||
      document.activeElement?.matches('input,textarea,select,[contenteditable]:not([contenteditable=false])')) return true;
  // The transport reports only the foreground project. Its controls may be hidden while recording.
  if (document.querySelector('[data-film-transport=busy]')) return true;
  const busy = 'dialog[open],[aria-modal="true"]:not(dialog),[data-recording]:not([data-recording=false]),[data-playing=true]:not(video)';
  for (const el of document.querySelectorAll(busy)) {
    if (!el.closest('[inert],[hidden]') && el.getClientRects().length) return true;
  }
  return Array.from(document.querySelectorAll('video,audio')).some(m => !m.paused && !m.ended && (!m.muted || !m.loop));
}

/* The gallery can replay any earned card. Only the current inbox can acknowledge it. */
let showInWindow;
export function replayEarned(item, signal, done) {
  return showInWindow?.([item], signal, done) ?? false;
}

export function mountInbox(host, { locale, scope, current }) {
  const t = words(locale);
  const lifetime = new AbortController();
  const {signal} = lifetime;
  const live = () => !signal.aborted && current();
  const endpoint = '/api/community/badges/inbox', media = '/api/community/badges/art/';
  const root = tag('div','root');
  const mini = tag('img','mini');
  mini.alt = '';
  const seal = tag('canvas','seal');
  seal.width = seal.height = 146;
  const flecks = tag('canvas','flecks');
  flecks.width = 500; flecks.height = 144;
  const grade = tag('span','grade'), title = tag('strong','title');
  const chip = tag('span','chip',seal,mini);
  const open = pressed('open',()=>{
    // A later receipt may be announced while an older one still awaits a visit.
    const next = alert?.batch ?? [];
    if (show([...next,...items.filter(x => !next.includes(x))])) dismiss(true);
  },chip,grade,title,tag('span','arrow'));
  const hide = pressed('hide',()=>dismiss(true),'×');
  hide.setAttribute('aria-label',t.close);
  const note = tag('div','note',open,hide,tag('i','glint'),flecks);
  const polite = tag('span','status');
  polite.setAttribute('role','status');
  note.hidden = true;
  root.lang = locale;
  root.append(note,polite);
  host.replaceChildren(root);
  let items = [], lastList = '', active, alert, refreshTimer, safeTimer, retryTimer;
  let loading = false, queued = false, saving = false, ready = performance.now()+1100, failures = 0;
  const handled = new Set(), acknowledged = new Set(), unsaved = new Set(), held = new Set();

  function dismiss(remember) {
    const a = alert;
    if (!a) return;
    if (remember) {
      for (const {key,badge} of a.batch) {
        handled.add(badge.id);
        try { if (key) localStorage.setItem(key,'handled'); } catch { /* Keep it in memory. */ }
      }
    }
    a.controller.abort();
    cancelAnimationFrame(a.frame);
    if (a.url) URL.revokeObjectURL(a.url);
    mini.onload = null;
    mini.removeAttribute('src');
    delete note.dataset.arriving;
    note.hidden = true;
    polite.textContent = title.textContent = grade.textContent = '';
    alert = undefined;
  }
  function forget() {
    items = []; lastList = '';
    dismiss(false);
    active?.stop();
  }
  async function request(path, cancel, ids) {
    if (!live()) throw Error('Session changed');
    const headers = { 'x-openfilm-account':scope, ...(ids ? {'content-type':'application/json'} : {}) };
    const response = await fetch(path, {
      signal:AbortSignal.any([signal,cancel,AbortSignal.timeout(20000)]), cache:'no-store',
      credentials:'same-origin',redirect:'error', headers,
      ...(ids ? {method:'PUT',body:JSON.stringify({ids})} : {}),
    });
    if (!live() || cancel.aborted) throw Error('Stale request');
    if ([401,403,409].includes(response.status)) forget();
    if (!response.ok) throw Error('Request unavailable');
    return response;
  }
  const art = async (file, cancel) => {
    if (!/^[a-z][a-z0-9]{0,25}(?:-(?:back|sm))?\.(?:webp|glb)$/.test(file)) throw Error('Invalid media');
    const blob = await (await request(media+file,cancel)).blob();
    if (!live() || cancel.aborted) throw Error('Stale image');
    return blob;
  };

  function announce(batch, arriving = false) {
    const first = batch[0];
    // A refresh replaces the receipt objects. Keep the live ones for the reveal and reuse the thumbnail.
    if (alert?.batch[0].badge.id === first.badge.id) {
      const sameCount = alert.batch.length === batch.length;
      alert.batch = batch;
      if (sameCount) return;
    } else dismiss(false);
    const kind = kindFor(first.card.grade);
    const copy = noticeText(first,batch.length,locale);
    note.dataset.kind = kind;
    title.textContent = copy.title;
    grade.textContent = copy.grade;
    polite.textContent = [copy.grade,copy.title].join(' · ');
    open.title = polite.textContent;
    if (alert) return;
    const a = { batch, controller:new AbortController() };
    alert = a;
    // A project can have its own document with an auto-focused composer. Restore an existing notice there immediately.
    try { if (first.key) localStorage.setItem(first.key,'pending'); } catch { /* This window still has the notice. */ }
    mini.hidden = true;
    seal.hidden = false;
    night(seal,1);
    if (copy.thumbnail) art(copy.thumbnail,a.controller.signal).then(blob => {
      if (alert !== a) return;
      a.thumbnail = blob;
      mini.onload = () => { if (alert === a) { mini.hidden = false; seal.hidden = true; } };
      mini.src = a.url = URL.createObjectURL(blob);
    }).catch(()=>{});
    note.hidden = false;
    if (!arriving || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    note.dataset.arriving = '';
    const start = performance.now();
    const tick = () => {
      if (alert !== a) return;
      const elapsed = (performance.now()-start)/1000;
      if (!copy.thumbnail) night(seal,elapsed);
      shimmer(flecks,kind,elapsed);
      if (elapsed < 2.8) a.frame = requestAnimationFrame(tick);
      else delete note.dataset.arriving;
    };
    tick();
  }
  function consider() {
    clearTimeout(safeTimer);
    if (!live()) return;
    let pending = false;
    const batch = items.filter(x => {
      const state = noticeState(x.key);
      if (state === 'handled') handled.add(x.badge.id);
      if (handled.has(x.badge.id)) return false;
      // Older versions wrote '1' on display, even if the person never clicked.
      if (state === 'pending' || state === '1') pending = true;
      return true;
    });
    if (!batch.length) return dismiss(false);
    if (alert) return announce(batch);
    if (active || document.hidden) return;
    if (pending) return announce(batch);
    if (!host.getClientRects().length || held.size || occupied()) {
      ready = performance.now()+1000;
      safeTimer = setTimeout(consider,400);
    } else if (performance.now()<ready) safeTimer = setTimeout(consider,Math.ceil(ready-performance.now()));
    else announce(batch,true);
  }
  // Wait for a quiet moment only for the initial arrival. Editing never closes an existing notice.
  function deferArrival() {
    ready = performance.now()+1100;
  }
  function later(delay) {
    clearTimeout(refreshTimer);
    if (live() && !document.hidden) refreshTimer = setTimeout(refresh,delay);
  }
  async function flush() {
    if (!live() || saving || !unsaved.size) return;
    clearTimeout(retryTimer);
    saving = true;
    const ids = [...unsaved];
    try {
      const reply = await request(endpoint,signal,ids);
      if ((await reply.json()).ok !== true || !live()) throw Error('Not acknowledged');
      ids.forEach(id => unsaved.delete(id));
      failures = 0;
      window.dispatchEvent(new Event('openfilm:badge-shelf'));
    } catch { failures++; }
    finally {
      saving = false;
      if (live() && unsaved.size) retryTimer = setTimeout(flush,failures ? Math.min(60000,1500*2**Math.min(6,failures)) : 0);
    }
  }
  function show(batch, origin, done) {
    if (!live() || !batch.length || active || origin?.aborted) return false;
    const session = {stop() {
      if (active !== session) return;
      active = undefined;
      origin?.removeEventListener('abort',session.stop);
      session.release?.();
      deferArrival();
      consider();
    }};
    active = session;
    origin?.addEventListener('abort',session.stop,{once:true});
    const preview = alert?.batch[0] === batch[0] ? alert.thumbnail : null;
    import('./unlock.js').then(({openUnlock})=>{
      if (!live() || active !== session) return;
      session.release = openUnlock({ items:batch, locale, art, preview, onClose:session.stop,
        onReveal(id) {
          if (!live() || active!==session || acknowledged.has(id)) return;
          const entry = batch.find(x=>x.badge.id===id);
          if (!entry) return;
          done?.(id);
          if (!entry.badge.unrevealed && !items.some(x=>x.badge.id===id)) return;
          acknowledged.add(id); unsaved.add(id);
          items = items.filter(x=>x.badge.id!==id);
          consider();
          void flush();
        },
      });
    }).catch(()=>{ session.stop(); polite.textContent = t.fail; });
    return true;
  }

  async function refresh() {
    if (!live() || document.hidden) return;
    if (loading) { queued = true; return; }
    loading = true;
    try {
      const reply = await request(endpoint,signal);
      if (!live()) { forget(); return; }
      const next = inboxItems(await reply.json());
      await Promise.all(next.map(async x=>{ x.key = await stamp(scope,x.badge); }));
      if (!live() || document.hidden) return;
      items = next.filter(x=>!acknowledged.has(x.badge.id));
      const list = items.map(x=>x.badge.id).join();
      if (lastList !== list) {
        lastList = list;
        deferArrival();
        window.dispatchEvent(new Event('openfilm:badge-shelf'));
      }
      consider();
      void flush();
    } catch { /* Offline or an older service. Keep editing; retry on resume. */ }
    finally {
      loading = false;
      later(queued ? 320 : 60000);
      queued = false;
    }
  }
  function listen(target,event,fn) { target.addEventListener(event,fn,{capture:true,signal}); }
  listen(document,'pointerdown',e=>{ if (!root.contains(e.target)) { held.add(e.pointerId); deferArrival(); } });
  for (const key of ['pointerup','pointercancel']) listen(document,key,e=>{ if (held.delete(e.pointerId)) deferArrival(); });
  for (const key of ['focusin','focusout','keydown','beforeinput','compositionstart','compositionend','play','pause','fullscreenchange','wheel']) {
    listen(document,key,e=>{
      if (key==='keydown' && e.key==='Escape' && note.contains(e.target)) { dismiss(true); return; }
      if (!root.contains(e.target)) deferArrival();
    });
  }
  listen(window,'blur',e=>{ if (e.target === window) { held.clear(); deferArrival(); } });
  listen(window,'focus',e=>{ if (e.target === window) { deferArrival(); later(280); } });
  listen(window,'storage',e=>{
    if (e.key?.startsWith(noticePrefix)) consider();
  });
  listen(window,'online',()=>later(100));
  listen(window,'openfilm:inbox-pending',()=>later(220));
  listen(window,'openfilm:badges-changed',e=>{ if (e.detail?.count) later(250); });
  listen(document,'visibilitychange',()=>{
    if (document.hidden) { held.clear(); deferArrival(); }
    else { deferArrival(); later(0); }
  });
  listen(window,'pagehide',forget);
  listen(window,'pageshow',()=>later(0));
  showInWindow = show;
  void refresh();
  return { refresh:()=>later(350), destroy() {
    lifetime.abort(); forget();
    if (showInWindow===show) showInWindow=undefined;
    clearTimeout(refreshTimer); clearTimeout(safeTimer); clearTimeout(retryTimer);
    root.remove();
  }};
}

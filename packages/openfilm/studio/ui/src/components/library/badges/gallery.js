/* One earned-only collection for the editor, website profiles and account. Artwork is read with the same
 * account and profile as the card, never from a public directory or a cache shared by accounts. */
import { words } from './i18n/words.js';
import { replayEarned } from './inbox.js';

const paths = {
  lock:'M7 10V7a5 5 0 1 1 10 0v3M5 10h14v11H5zM12 14v3',
  check:'m4 12 5 5L20 6', close:'m6 6 12 12M6 18 18 6', prev:'m15 6-6 6 6 6', next:'m9 6 6 6-6 6',
  laurel:'M18.2 22.5Q6.6 16.4 10.5 6.5Q10.6 17.1 18.2 22.5ZM10.5 7Q10.1 2.8 15 1Q14.7 5.7 10.5 7ZM9.5 11.3Q5.6 9.7 6 4.9Q9.5 6.8 9.5 11.3ZM10.3 12.2Q10.8 8 15.2 6.8Q14.2 11.1 10.3 12.2ZM11.3 16.8Q6.4 15.8 5.3 11.3Q9.1 12.5 11.3 16.8ZM12.1 16.4Q10.9 12.7 14.9 10.9Q15.2 14.8 12.1 16.4ZM15.7 21.4Q10.4 21.8 8 17.6Q12 17.4 15.7 21.4ZM15.4 20.2Q12.6 17.6 16 14.5Q17.7 18 15.4 20.2Z',
  eye:'M2 12q10-16 20 0-10 16-20 0Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  replay:'M3 10a9 9 0 1 1 2 8M3 4v6h6M11 8v8l6-4z',
  plus:'M12 5v14M5 12h14', info:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v5M12 7.7v.3',
  sort:'m4 8 4-4 4 4M8 4v15m4-3 4 4 4-4m-4 4V5',
};
const el = (tag, cls, ...children) => {
  const node = document.createElement(tag);
  node.className = cls;
  node.append(...children.filter(child => child != null));
  return node;
};
const box = (cls, ...children) => el('div', cls, ...children);
function icon(key) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',paths[key]);
  svg.append(path);
  return svg;
}
// Anonymous celestial marks. Only their arrangement varies, never their meaning.
const skyShapes = [
  'M12 1c1.5 8 2.6 9.3 10 11-7.4 1.4-8.6 3-10 11C10.6 15 9.4 13.4 2 12 9.4 10.3 10.5 9 12 1Z',
  'M11 2.6A9.6 9.6 0 1 0 21 15 9.4 9.4 0 0 1 11 2.6ZM17 3l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z',
  'M9 6q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8ZM17 1q.8 5 5 5.5-4.2.5-5 5.5-.8-5-5-5.5Q16.2 6 17 1Z',
  'M12 1l2 8 6-5-5 6 8 2-8 2 5 6-6-5-2 8-2-8-6 5 5-6-8-2 8-2-5-6 6 5Z',
  'M15 1l1.7 6.2L23 9l-6.3 1.8L15 17l-1.8-6.2L7 9l6.2-1.8ZM11 11L1 21l8-11ZM13 14l-8 9 7-11Z',
  'M12 1c1 5.5 5 10 9 11-4 1-8 5.5-9 11C11 17.5 7 13 3 12 7 11 11 6.5 12 1ZM12 7l-4 5 4 5 4-5Z',
];
function skyMark(position) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  path.setAttribute('d',skyShapes[(position + Math.floor(position / 6) * 3) % skyShapes.length]);
  path.setAttribute('fill-rule','evenodd');
  svg.append(path);
  return svg;
}
function button(cls, label, action, ...contents) {
  const b = el('button', cls, ...(contents.length ? contents : [label]));
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.onclick = action;
  return b;
}

// Track the whole path. A drag that returns to its origin is still a drag.
// Keep native click activation for keyboard and assistive technology.
export function bindBadgeInput(surface, { flip, startDrag, signal }) {
  let press, suppressClick = false;
  const options = { signal };
  surface.addEventListener('pointerdown', event => {
    if (press || event.button !== 0 || event.isPrimary === false) return;
    surface.setPointerCapture(event.pointerId);
    press = { id:event.pointerId, x:event.clientX, y:event.clientY };
    suppressClick = false;
  },options);
  function move(event) {
    if (!press || event.pointerId !== press.id) return;
    if (!suppressClick) {
      const dx = event.clientX - press.x, dy = event.clientY - press.y;
      const distance = Math.hypot(dx,dy);
      if (distance <= 4) return;
      suppressClick = true;
      // Only movement beyond the tap tolerance changes the pose.
      press.x += dx * 4 / distance;
      press.y += dy * 4 / distance;
      press.rotate = startDrag();
    }
    press.rotate?.(event.clientX - press.x,event.clientY - press.y);
  }
  surface.addEventListener('pointermove',move,options);
  function end(event) {
    if (!press || event.pointerId !== press.id) return;
    if (event.type !== 'pointerup') suppressClick = true;
    else if (!suppressClick) move(event);
    press = null;
  }
  for (const event of ['pointerup','pointercancel','lostpointercapture']) surface.addEventListener(event,end,options);
  surface.addEventListener('click',event => {
    if (!event.detail || !suppressClick) flip();
  },options);
}

export function collectionOf(data, owner, t) {
  if (!Array.isArray(data?.pinned) || !Array.isArray(data.cards) || (owner && !Array.isArray(data.badges))) throw Error('Missing collection');
  const earned = new Map((owner ? data.badges : []).filter(row => row?.earnedAt && Number.isFinite(Date.parse(row.earnedAt))).map(row => [row.id,row]));
  const cards = new Map();
  const sealed = [];
  for (const card of data.cards) {
    const { id, grade, source, series } = card;
    if (!/^[a-z][a-z0-9]{0,25}$/.test(id) || !Number.isInteger(grade) || !t.grades[grade]) continue;
    if (owner ? !earned.has(id) : !data.pinned.includes(id)) continue;
    const [name, caption] = card[t.lang] ?? card.en;
    const row = earned.get(id);
    const reason = grade === 6 && !row ? null : card.reason?.[t.lang] ?? card.reason?.en;
    // Even the owner's showcase picker must not spoil a sealed surprise.
    if (grade === 6 && row?.unrevealed && !data.pinned.includes(id)) sealed.push(id);
    const goals = grade <= 2 && series && row?.next ? t.goals(series) : null;
    cards.set(id, { id, grade, name, caption, reason, rank:t.grades[grade], source:row?.legacy ? 'legacy' : source,
      date:row?.earnedAt, goals, next:goals ? row.next : null, serial:row?.serial, timecode:row?.timecode });
  }
  const pinned = [...new Set(data.pinned)].filter(id => cards.has(id));
  if (owner && (pinned.length !== data.pinned.length || cards.size !== earned.size)) throw Error('Incomplete collection');
  const order = [...cards.keys()].filter(id=>!sealed.includes(id)).sort((a,b) => owner ? Date.parse(cards.get(b).date) - Date.parse(cards.get(a).date) : 0);
  // A private count is the entire representation of undiscovered pieces.
  // No catalogue, asset name, per-slot identity or rule is needed.
  const n = data.hiddenRemaining;
  const hiddenRemaining = owner && Number.isSafeInteger(n) && n > 0 && n <= 24 ? n : 0;
  return { pinned, cards, order, hiddenRemaining, sealed };
}

export function mountCollection(host, { locale, owner, read, media, standalone = false, initial = '', onClose = () => {} }) {
  const t = words(locale);
  const earnedItems = new Map();
  function receive(data) {
    const collection = collectionOf(data,owner,t);
    if (owner) {
      earnedItems.clear();
      const raw = new Map(data.cards.map(card=>[card.id,card]));
      for (const badge of data.badges) if (collection.cards.has(badge.id)) {
        earnedItems.set(badge.id,{badge,card:raw.get(badge.id)});
      }
      if (collection.sealed.length) window.dispatchEvent(new Event('openfilm:inbox-pending'));
    }
    return collection;
  }
  const format = new Intl.DateTimeFormat(locale, { dateStyle:'long' });
  const lifetime = new AbortController();
  const {signal} = lifetime;
  const shelf = box(standalone ? 'of-gallery of-full' : 'of-gallery');
  const dialog = el('dialog','of-dialog');
  dialog.lang = locale;
  shelf.lang = locale;
  host.replaceChildren(shelf,dialog);
  const titleId = 'of-award-' + Math.random().toString(36).slice(2);
  dialog.setAttribute('aria-labelledby', titleId);
  let state, draft, sorting, active, turn, focus, detail, morph, busy = false, dataVersion = 0, invalidate = false;
  const urls = new Map(), known = new Map(), spares = new Map();
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const message = box('of-message');
  message.setAttribute('role','alert');
  function imageUrl(file) {
    if (!urls.has(file)) {
      const pending = media(file,signal).then(blob => {
        signal.throwIfAborted();
        const url = URL.createObjectURL(blob);
        known.set(file,url);
        spare(file,url);
        return url;
      }).catch(error => { urls.delete(file); throw error; });
      urls.set(file,pending);
    }
    return urls.get(file);
  }
  // Read ahead of the press, so that a piece is there when it is opened.
  const expect = id => { if (state.cards.has(id)) imageUrl(id + '.webp').catch(() => {}); };
  function portrait() {
    const img = el('img','of-art');
    img.draggable = false;
    img.alt = '';
    img.decoding = 'sync';
    return img;
  }
  // A new element loads its picture a moment later, even one read before. One that has loaded it is kept for the next use.
  function spare(file,url) {
    const img = portrait();
    img.src = url;
    img.decode().then(() => { if (!signal.aborted) spares.set(file,img); }).catch(() => {});
  }
  function image(id, suffix = '-sm') {
    const file = id + suffix + '.webp', url = known.get(file);
    const img = spares.get(file) ?? portrait();
    spares.delete(file);
    if (url) {
      if (!img.src) img.src = url;
      spare(file,url);
    } else imageUrl(file).then(late => {
      // Only a picture that comes later fades in.
      if (signal.aborted || img.src) return;
      img.src = late;
      img.classList.add('of-late');
    }).catch(() => {
      if (!signal.aborted && !img.src) { img.alt = state.cards.get(id).name; img.classList.add('of-missing'); }
    });
    return img;
  }
  function stop() {
    turn?.abort();
    turn = undefined;
    active = undefined;
  }
  function close() {
    if (busy) return;
    stop();
    dialog.close();
    dialog.replaceChildren();
    draft = detail = null;
    const restore = focus?.isConnected ? focus : shelf.querySelector('[data-focus="' + focus?.dataset?.focus + '"]') ?? shelf.querySelector('button');
    restore?.focus({preventScroll:true});
    onClose();
    if (invalidate) load();
  }
  const exit = () => button('of-round of-close',t.close,close,icon('close'));
  const heading = label => Object.assign(el('h2','of-name',label),{id:titleId});
  function present(keepFocus) {
    dialog.scrollTop = 0;
    const title = dialog.querySelector('.of-name');
    title.tabIndex = -1;
    (keepFocus || title).focus({preventScroll:true});
  }
  function show(view, node, keepFocus) {
    const old = dialog.open;
    if (!old) focus = document.activeElement;
    const from = old && dialog.dataset.view !== view && !still() ? dialog.getBoundingClientRect() : null;
    morph?.cancel();
    if (view !== 'detail') detail = null;
    dialog.dataset.view = view;
    dialog.replaceChildren(node);
    if (!old) dialog.showModal();
    if (from) reshape(from,node);
    present(keepFocus);
  }
  // Between the list and a piece the frame grows or shrinks around what it holds, which is laid out once and stays put.
  function reshape(from,node) {
    const to = dialog.getBoundingClientRect();
    node.style.width = to.width + 'px';
    node.style.height = to.height + 'px';
    dialog.classList.add('of-reshape');
    const frame = morph = dialog.animate([from,to].map(({width,height}) => ({width:width + 'px',height:height + 'px'})),
      {duration:240,easing:'cubic-bezier(.2,.7,.3,1)'});
    frame.onfinish = frame.oncancel = () => {
      node.style.width = node.style.height = '';
      if (morph !== frame) return;
      morph = null;
      dialog.classList.remove('of-reshape');
    };
  }
  async function save(ids, after) {
    if (busy || !owner) return;
    busy = true;
    message.textContent = '';
    dialog.setAttribute('aria-busy','true');
    try {
      const updated = receive(await read(ids,signal));
      if (signal.aborted) return;
      state = updated;
      draw();
      busy = false;
      after();
    } catch {
      if (!signal.aborted) message.textContent = t.error;
    } finally {
      busy = false;
      dialog.removeAttribute('aria-busy');
    }
  }
  function pinButton(id, order, cls, label) {
    const {rank,name,grade} = state.cards.get(id);
    const b = button(cls, name + ' · ' + rank, () => inspect(id, order), image(id), label);
    b.dataset.focus = id;
    b.dataset.grade = grade;
    b.title = name + ' · ' + rank;
    b.onpointerenter = b.onfocus = () => expect(id);
    return b;
  }
  function secrets() {
    const n = state.hiddenRemaining;
    if (!owner || !n) return null;
    const label = t.undiscovered.replace('{n}',String(n));
    const tray = box('of-sealed');
    tray.setAttribute('aria-hidden','true');
    // Positions are decorative. No slot represents a particular badge or category.
    for (let i = 0; i < n; i++) tray.append(el('span','of-mystery',skyMark(i)));
    return box('of-secrets',box('of-secret-head',el('strong','',t.secrets),el('span','',label)),tray);
  }
  function draw() {
    const {pinned,order,cards,hiddenRemaining} = state;
    shelf.replaceChildren();
    if (!owner && !pinned.length) return;
    const manage = button('of-link',t.manage,() => edit(),t.manage,icon('next'));
    manage.dataset.focus = 'edit';
    const count = standalone ? order.length + state.sealed.length : pinned.length;
    shelf.append(box('of-head',el('h3','',standalone ? t.shelf : t.wall,el('small','',String(count))),owner && order.length ? manage : null));
    if (state.sealed.length) {
      const reveal = button('of-link of-unseal',t.sealed,() => {
        const id = state.sealed[0];
        if (!replayEarned(earnedItems.get(id),signal,()=>{
          state.sealed = state.sealed.filter(k=>k!==id);
          state.order.unshift(id);
          draw();
        })) window.dispatchEvent(new Event('openfilm:inbox-pending'));
      },skyMark(0),t.found,icon('next'));
      shelf.append(reveal);
    }
    if (!order.length) {
      if (state.sealed.length) { if (standalone && hiddenRemaining) shelf.append(secrets()); return; }
      shelf.append(el('p','of-empty',t.first));
      if (hiddenRemaining) shelf.append(standalone ? secrets() : button('of-link',t.shelf,() => edit(),t.shelf,icon('next')));
      return;
    }
    if (standalone) {
      const grid = box('of-inventory');
      for (const id of order) {
        const {name,date} = cards.get(id);
        grid.append(pinButton(id, order, 'of-tile', box('of-tile-label',el('strong','',name),el('small','',format.format(new Date(date))))));
      }
      shelf.append(el('p','of-empty',t.private),grid);
      if (hiddenRemaining) shelf.append(secrets());
    } else if (pinned.length) {
      shelf.append(box('of-wall',...pinned.map(id => pinButton(id,pinned,'of-pin'))));
    } else shelf.append(button('of-link of-choose',t.choose,edit,icon('plus'),t.choose));
  }

  function edit(restore) {
    if (!owner || busy) return;
    stop();
    if (!draft) { draft = [...state.pinned]; sorting = false; }
    const others = state.order.filter(id => !draft.includes(id));
    const order = [...draft,...others];
    const count = el('span','of-count');
    const updated = button('of-primary', t.save, () => save(draft,close));
    const sort = button('of-link', sorting ? t.done : t.sort, () => { sorting = !sorting; edit(); },icon('sort'),sorting ? t.done : t.sort);
    const all = button('of-link',t.select,() => {
      draft = draft.length === order.length ? [] : [...draft,...order.filter(id => !draft.includes(id))];
      update();
    });
    const list = box('of-options');
    const picks = new Map();
    function update() {
      updated.disabled = draft.join() === state.pinned.join();
      count.textContent = t.selected + '  ' + draft.length;
      sort.disabled = draft.length < 2;
      all.textContent = draft.length === order.length ? t.clear : t.select;
      all.setAttribute('aria-label',all.textContent);
      for (const [id, control] of picks) control.setAttribute('aria-pressed',String(draft.includes(id)));
    }
    let moving;
    function move(id, destination) {
      const start = draft.indexOf(id);
      if (start < 0 || destination < 0 || destination >= draft.length || start === destination) return;
      const scroll = list.scrollTop;
      draft.splice(start,1);
      draft.splice(destination,0,id);
      edit(id);
      dialog.querySelector('.of-options').scrollTop = scroll;
    }
    for (const id of sorting ? draft : order) {
      const {name} = state.cards.get(id);
      const item = box('of-option');
      const open = pinButton(id,order,'of-open',el('span','',name));
      open.dataset.edit = id;
      item.append(open);
      if (sorting) {
        item.draggable = true;
        item.ondragstart = e => { moving = id; e.dataTransfer.setData('text/plain',name); };
        item.ondragend = () => { moving = null; };
        item.ondragover = e => e.preventDefault();
        item.ondrop = e => { e.preventDefault(); if (moving) move(moving,draft.indexOf(id)); };
        const i = draft.indexOf(id);
        const direction = (dir,k) => {
          const b = button('of-round', t[k] + ' ' + name, () => move(id,i+dir),icon(k));
          b.disabled = i+dir < 0 || i+dir >= draft.length;
          return b;
        };
        item.append(box('of-move',direction(-1,'prev'),direction(1,'next')));
      } else {
        const pick = button('of-pick',t.show+' · '+name,() => {
          const i = draft.indexOf(id);
          if (i >= 0) draft.splice(i,1); else draft.push(id);
          update();
        },icon('check'));
        picks.set(id,pick);
        item.append(pick);
      }
      list.append(item);
    }
    if (!sorting && state.hiddenRemaining) list.append(secrets());
    update();
    message.textContent = '';
    if (!order.length) {
      show('manage',box('of-manager',box('of-manage-head',heading(t.shelf),exit()),list));
      return;
    }
    const header = box('of-manage-head',heading(t.edit),count,exit());
    const back = typeof restore === 'string' ? list.querySelector('[data-edit="'+restore+'"]') : null;
    show('manage',box('of-manager',header,box('of-links',sorting ? null : all,sort),list,message,
      box('of-footer',el('small','',t.hint),button('of-link',t.cancel,close),updated)),back);
    back?.scrollIntoView({block:'nearest'});
  }

  function model(id, controller) {
    const {signal} = controller;
    // The thumbnail is the same portrait and was on the page already. The large one takes its place when it is here.
    const large = spares.has(id + '.webp');
    const poster = image(id,large ? '' : '-sm');
    const canvas = el('canvas','of-model');
    canvas.setAttribute('aria-hidden','true');
    let viewer, back = false, generation = 0;
    const surface = button('of-object of-flip',t.flip,null,poster,canvas);
    surface.disabled = true;
    surface.setAttribute('aria-description',t.rotate);
    const stand = box('of-stage',surface);
    bindBadgeInput(surface, {
      signal,
      flip() {
        if (viewer) viewer.flip();
        else { side(!back); rest(back); }
      },
      startDrag: () => viewer?.startDrag(),
    });
    function side(value) {
      back = value;
      surface.setAttribute('aria-label',back ? t.front : t.flip);
    }
    async function rest(value) {
      const version = ++generation;
      const image = new Image();
      try {
        image.src = await imageUrl(id+(value ? '-back' : '')+'.webp');
        await image.decode();
        if (signal.aborted || version !== generation) return;
        poster.src = image.src;
        canvas.classList.remove('of-live');
      } catch { if (!viewer && !signal.aborted) side(!value); }
    }
    function fallback() {
      if (signal.aborted) return;
      viewer?.destroy();
      viewer = null;
      surface.removeAttribute('aria-description');
      canvas.hidden = true;
      surface.disabled = false;
      rest(back);
    }
    poster.addEventListener('error',() => { canvas.classList.add('of-live'); },{signal});
    canvas.addEventListener('webglcontextlost',fallback,{signal,once:true});
    // A press alone keeps the exact Blender portrait in view.
    function motion() {
      ++generation;
      canvas.classList.add('of-live');
    }
    async function exposure(suffix) {
      const face = new Image();
      face.src = await imageUrl(id+suffix+'.webp');
      await face.decode();
      return face;
    }
    const front = exposure('');
    if (!large) front.then(face => {
      if (signal.aborted || generation || back) return;
      poster.classList.remove('of-missing');
      poster.alt = '';
      poster.src = face.src;
    }).catch(() => {});
    // Only the active piece needs both photographs and a mesh.
    (async () => {
      const [{mountBadge: mount},blob,face,reverse] = await Promise.all([
        import('./viewer.js'),media(id+'.glb',signal),front,exposure('-back'),
      ]);
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      try { viewer = await mount(canvas,url,{ badgeId:id,signal,portraits:[face,reverse],onMotion:motion,onSide:side,onRest:rest }); }
      finally { URL.revokeObjectURL(url); }
      surface.disabled = false;
    })().catch(fallback);
    return stand;
  }

  function inspect(id,order) {
    if (busy || !state.cards.has(id) || !order.includes(id)) return;
    stop();
    turn = new AbortController();
    const item = state.cards.get(id);
    const {name,grade,source,caption,reason,date,serial,timecode,goals,next} = item;
    const index = order.indexOf(id);
    const stage = model(id,turn);
    const panel = box('of-panel');
    const progress = t.progress.replace('{grade}',t.grades[grade+1]);
    const current = {id, order, index, progress:false, story};
    active = current;
    const plaque = el('span','of-rank',icon('laurel'),item.rank,icon('laurel'));
    const eyebrow = box('of-eyebrow',plaque);
    const info = el('p','of-explanation',t[source+'Info']);
    info.hidden = true;
    function story(focusGoal = false) {
      current.progress = false;
      const more = button('of-source',t[source],() => {
        info.hidden = !info.hidden;
        more.setAttribute('aria-expanded',String(!info.hidden));
      },t[source],icon('info'));
      more.setAttribute('aria-expanded','false');
      info.hidden = true;
      const dateEl = date ? el('time','',t.date.replace('{date}',format.format(new Date(date)))) : null;
      if (dateEl) dateEl.dateTime = date;
      const meta = box('of-metadata',dateEl,more);
      if (owner && !location.pathname.endsWith('/account/preview')) {
        const play = button('of-source of-replay',t.celebrate,()=>replayEarned(earnedItems.get(id),signal),icon('replay'));
        play.title = t.celebrate;
        meta.append(play);
      }
      const legacy = source === 'legacy';
      const hidden = grade === 6;
      const subtitle = !reason || hidden ? el('p','of-caption',caption) : null;
      const label = legacy ? t.currentRule : hidden ? t.unlock : t.requirement;
      const privacy = hidden ? el('small','of-personal',icon('lock'),t.onlyYou) : null;
      const clauses = reason && t.lang === 'zh' ? reason.split(/(?<=[，。])/u).filter(Boolean) : [];
      const text = clauses.length === 2 && clauses.every(c => c.length <= 21)
        ? clauses.map(c => el('span','of-phrase',c)) : [reason];
      const rule = reason ? box('of-rule',box('of-rule-label',el('strong','',label),privacy),el('p','',...text)) : null;
      const inscription = [serial ? 'Nº ' + String(serial).padStart(2,'0') : '', timecode].filter(Boolean).join('  ·  ');
      const serialNo = inscription ? el('span','of-number',inscription) : null;
      const body = box('of-description',eyebrow,heading(name),serialNo,subtitle,rule,meta,info);
      panel.replaceChildren(body);
      if (owner) {
        const go = goals ? button('of-goal',progress,showProgress,progress,icon('next')) : null;
        const toggle = button('of-visible',t.show,() => {
          const value = draft ?? state.pinned;
          const changed = value.includes(id) ? value.filter(k => k !== id) : [...value,id];
          if (draft) { draft = changed; mark(); }
          else save(changed,mark);
        },icon('eye'),t.show,el('span','of-switch'));
        toggle.setAttribute('role','switch');
        const mark = () => toggle.setAttribute('aria-checked',String((draft ?? state.pinned).includes(id)));
        mark();
        message.textContent = '';
        panel.append(message,box('of-actions',toggle,go));
        if (focusGoal) go?.focus();
      }
    }
    function showProgress() {
      current.progress = true;
      const back = button('of-goal',t.back,() => story(true),icon('prev'),name);
      const body = box('of-progress',back,heading(progress));
      function meter(label,n,target) {
        const progress = el('progress','');
        progress.max = target;
        progress.value = n;
        progress.setAttribute('aria-label',label);
        body.append(box('of-counter',el('span','',label),el('b','',String(n),el('small','',' / '+target))),progress);
      }
      meter(goals[0],next.progress,next.target);
      if (next.extraTarget) meter(goals[1],next.extra,next.extraTarget);
      panel.replaceChildren(body);
      back.focus({preventScroll:true});
    }
    story();
    // From one piece to the next only the piece and its words change. The frame, the row below and their places stay.
    const same = detail?.order === order;
    if (!same) detail = frameFor(order);
    const {layout,main} = detail;
    // Longer words may make the frame taller, shorter ones do not make it smaller again under the pointer.
    if (same) main.style.minHeight = main.offsetHeight + 'px';
    main.replaceChildren(stage,panel);
    layout.dataset.grade = grade;
    delete layout.dataset.tone;
    if (grade === 6) {
      // Vary the surrounding light while keeping the exact portrait and mesh.
      const tone = id.charCodeAt(0) % 4;
      layout.dataset.tone = String(tone);
      const glints = box('of-glints', ...Array.from({length: 7}, () => el('i','')));
      glints.setAttribute('aria-hidden','true');
      stage.prepend(glints);
    }
    detail.mark(index);
    if (same) present();
    else show('detail',layout);
    detail.reveal(index,same);
    imageUrl(id + '.webp').catch(() => {}).then(() => {
      if (active === current) for (const k of [order[index+1],order[index-1]]) expect(k);
    });
  }
  /** What stays while one looks from piece to piece: the frame, its buttons and the row of all of them. */
  function frameFor(order) {
    const main = box('of-main');
    const leave = exit();
    const previous = draft ? button('of-return',t.back,() => edit(active.id),icon('prev'),t.edit) : null;
    if (draft) leave.onclick = () => edit(active.id);
    const layout = box('of-inspect',leave,previous,main);
    let mark = () => {}, reveal = mark;
    if (order.length > 1) {
      const reel = box('of-reel',...order.map(k => pinButton(k,order,'of-mini')));
      const arrow = (dir,key) => button('of-round',t[key],() => step(dir),icon(key));
      const before = arrow(-1,'prev'), after = arrow(1,'next');
      mark = index => {
        [...reel.children].forEach((pin,i) => pin.setAttribute('aria-current',String(i === index)));
        before.disabled = !order[index-1];
        after.disabled = !order[index+1];
      };
      // The row moves only when the piece is out of sight or at its very end, and then it glides.
      reveal = (index,glide) => {
        const spacing = reel.children[1].offsetLeft - reel.children[0].offsetLeft;
        const at = index * spacing - reel.scrollLeft;
        if (glide && at >= spacing * .5 && at <= reel.clientWidth - spacing * 1.5) return;
        const center = Math.floor(reel.clientWidth / spacing / 2);
        reel.scrollTo({left:(index - center) * spacing,behavior:glide && !still() ? 'smooth' : 'instant'});
      };
      reel.addEventListener('wheel',e => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.ctrlKey || reel.scrollWidth <= reel.clientWidth) return;
        e.preventDefault();
        reel.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 15 : 1);
      },{passive:false});
      layout.append(box('of-rail',before,reel,after));
    }
    addEventListener('resize',() => { main.style.minHeight = ''; },{signal});
    return {order,layout,main,mark,reveal};
  }
  function step(dir) {
    if (!active || busy) return;
    const {order,index} = active;
    if (order[index+dir]) inspect(order[index+dir],order);
  }
  function back() {
    if (busy) return;
    if (active?.progress) active.story(true);
    else if (draft && active) edit(active.id);
    else close();
  }
  dialog.addEventListener('keydown',e => {
    if (!active || e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    step(e.key === 'ArrowLeft' ? -1 : 1);
  });
  dialog.addEventListener('cancel',e => { e.preventDefault(); back(); });
  dialog.addEventListener('click',e => { if (e.target === dialog) back(); });
  async function load() {
    if (dialog.open) { invalidate = true; return; }
    const generation = ++dataVersion;
    invalidate = false;
    try {
      const data = await read(undefined,signal);
      if (signal.aborted || generation !== dataVersion) return;
      if (dialog.open) { invalidate = true; return; }
      state = receive(data);
      draw();
      if (initial && state.pinned.includes(initial)) inspect(initial,state.pinned);
      initial = '';
    } catch {
      if (signal.aborted || generation !== dataVersion) return;
      shelf.replaceChildren();
      if (owner) shelf.append(box('of-empty',t.fail,button('of-link',t.retry,load)));
    }
  }
  window.addEventListener('openfilm:badges-changed',load,{signal});
  if (owner) window.addEventListener('openfilm:badge-shelf',load,{signal});
  load();
  return () => {
    lifetime.abort();
    stop();
    dialog.close();
    host.replaceChildren();
    for (const pending of urls.values()) pending.then(url => URL.revokeObjectURL(url)).catch(() => {});
    urls.clear();
    known.clear();
    spares.clear();
  };
}

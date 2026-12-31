// The inbox supplies only the current owner's earned cards. No unrevealed catalog is bundled here.
import { bindBadgeInput } from './gallery.js';
import { mountBadge } from './viewer.js';
import { kindFor, light, night, revealPose } from './light.js';
import { words } from './i18n/words.js';

const paths = {
  replay: 'M3 12a9 9 0 1 1 2 5M3 4v8h7',
  close: 'm5 5 14 14M5 19 19 5',
  expand: 'm6 9 6 6 6-6',
  next: 'M4 12h16m-6-6 6 6-6 6',
  mark: 'M17 12H37Q40 12 40 15V27Q40 29 38.5 30.5L31 37V88Q31 92 27 92Q23 92 23 88V37L15.5 30.5Q14 29 14 27V15Q14 12 17 12Z M43 12H81Q86 12 86 17V27Q86 32 81 32H43V12Z M35 44H67Q72 44 72 49V58Q72 63 67 63H35Z',
};
function icon(key) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', key === 'mark' ? '8 6 84 92' : '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', paths[key]);
  svg.append(path);
  return svg;
}
function el(tag, part, ...children) {
  const node = document.createElement(tag);
  node.className = 'ou-' + part;
  node.append(...children);
  return node;
}
function button(part, label, action, ...contents) {
  const node = el('button', part, ...contents);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.onclick = action;
  return node;
}
function canvas(part, width, height = width) {
  const node = el('canvas', part);
  node.width = width;
  node.height = height;
  node.setAttribute('aria-hidden', 'true');
  return node;
}
function lift(node, percentage) {
  node.style.opacity = String(percentage);
  node.style.transform = 'translateY(' + 11 * (1 - percentage) ** 3 + 'px)';
}
async function picture(source, signal) {
  const image = new Image();
  image.draggable = false;
  image.alt = '';
  const blob = await source;
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
  image.src = url;
  await image.decode();
  signal.throwIfAborted();
  return image;
}

// A failed mesh or a lost GL context should never prevent the owner viewing their photographs.
// Only the front portrait is mandatory. Each item has a separate request and GPU lifetime.
function prepare(surface, relief, { id, art, portrait, signal, t, reducedMotion }) {
  let front, reverse, viewer, turn;
  let back = false, interactive = false;
  function showFront(image) {
    front?.remove();
    front = image;
    surface.prepend(front);
  }
  const otherSide = picture(art(id + '-back.webp', signal), signal).then((image) => {
    reverse = image;
    reverse.hidden = true;
    surface.prepend(reverse);
    if (interactive) surface.disabled = false;
  });
  const mesh = art(id + '.glb', signal);
  function side(value) {
    back = value;
    surface.setAttribute('aria-label', back ? t.front : t.flip);
  }
  function rest(value) {
    side(value && !!reverse);
    relief.style.opacity = '0';
    front.hidden = back;
    if (reverse) reverse.hidden = !back;
  }
  function motion() {
    front.hidden = true;
    if (reverse) reverse.hidden = true;
    relief.style.opacity = '1';
  }
  function fallback() {
    viewer?.destroy();
    viewer = null;
    rest(back);
    surface.removeAttribute('aria-description');
  }
  // Let the first photograph paint independently of the two optional downloads and WebGL.
  Promise.all([mesh, portrait, otherSide])
    .then(async ([blob, face]) => {
      signal.throwIfAborted();
      relief.addEventListener('webglcontextlost', fallback, { signal, once: true });
      viewer = await mountBadge(relief, blob, {
        badgeId: id,
        portraits: [face, reverse],
        isBack: () => back,
        signal,
        onSide: side,
        onRest: rest,
        onMotion: motion,
        reducedMotion,
      });
      signal.throwIfAborted();
      surface.setAttribute('aria-description', t.rotate);
      // This canvas is never reused after changing items. Free the browser context slot too.
      signal.addEventListener(
        'abort',
        () => relief.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(),
        { once: true }
      );
    })
    .catch(() => { /* The photographs work without a model. */ });
  bindBadgeInput(surface, {
    signal,
    flip() {
      if (surface.disabled) return;
      if (viewer) viewer.flip();
      else rest(!back);
    },
    startDrag: () => (surface.disabled ? undefined : viewer?.startDrag()),
  });
  return {
    showFront,
    start() {
      interactive = false;
      turn = true;
      surface.disabled = true;
      viewer?.present();
      rest(false);
    },
    present(pose) {
      if (pose.presence === 0) return;
      // A late model can add the moving light without snapping a visible portrait sideways.
      if (!viewer && pose.presence > 0.1) turn = false;
      if (viewer) {
        motion();
        viewer.present(turn ? pose.yaw : 0, turn ? pose.pitch : 0, pose.size, pose.sweep);
      }
      surface.style.transform = 'translateY(' + pose.y + 'px) scale(' + (viewer ? 1 : pose.size) + ')';
      surface.style.opacity = String(pose.presence);
    },
    finish() {
      viewer?.present();
      rest(false);
      surface.style.transform = 'none';
      surface.style.opacity = '1';
    },
    enable() {
      interactive = true;
      surface.disabled = !reverse;
    },
  };
}

/** Explicitly opened by the owner. A receipt is seen only after the actual portrait and title are visible. */
export function openUnlock({ items, locale = 'en', art, preview, onReveal, onClose }) {
  const t = words(locale);
  const {
    ceremonyNew: newBadge,
    ceremonyHidden: surprise,
    ceremonyRank: rank,
    ceremonyReplay: replay,
    ceremonyMore: more,
    ceremonyLess: less,
    ceremonyLoading: loading,
  } = t;
  const batch = items.filter(
    ({ card, badge }) =>
      card?.id &&
      card.id === badge?.id &&
      /^[a-z][a-z0-9]{0,25}$/.test(card.id) &&
      kindFor(card.grade) &&
      Number.isFinite(Date.parse(badge.earnedAt)) &&
      (card[t.lang] ?? card.en)?.[0]
  );
  if (!batch.length) throw Error('No earned badges');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const announced = new Set();
  // Only this dialog owns the decoded portraits. Keep models and backs on demand.
  const ahead = new Map();
  function readFront(n, signal) {
    signal.throwIfAborted();
    return picture(art(batch[n].card.id + '.webp', signal), signal);
  }
  function readAhead(n) {
    const end = Math.min(n + 2, batch.length - 1);
    for (const [i, entry] of ahead) {
      if (i > n && i <= end) continue;
      entry.controller.abort();
      ahead.delete(i);
    }
    for (let i = n + 1; i <= end; i++) {
      if (ahead.has(i)) continue;
      const controller = new AbortController();
      const portrait = readFront(i, controller.signal).catch(() => null);
      ahead.set(i, { controller, portrait });
    }
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'of-unlock';
  dialog.lang = locale;
  dialog.setAttribute('aria-label', newBadge);
  const close = button('close', t.close, exit, icon('close'));
  close.autofocus = true;
  const brand = el('div', 'brand', icon('mark'), 'OpenFilm');
  const cardView = el('article', 'card');
  dialog.append(cardView, brand, close);
  const previous = document.activeElement;
  let stage,
    index,
    ready,
    closed = false;
  function destroy() {
    if (closed) return;
    closed = true;
    stage?.abort();
    for (const entry of ahead.values()) entry.controller.abort();
    ahead.clear();
    dialog.close();
    dialog.remove();
    if (previous?.isConnected) previous.focus?.({ preventScroll: true });
  }
  function exit() {
    if (closed) return;
    destroy();
    onClose?.();
  }
  dialog.oncancel = (event) => {
    event.preventDefault();
    exit();
  };
  dialog.onclick = (event) => {
    if (event.target === dialog) exit();
  };
  dialog.onclose = exit;
  dialog.onkeydown = (event) => {
    event.stopPropagation();
    if (!ready || event.altKey || event.metaKey || event.ctrlKey) return;
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step && batch[index + step]) {
      event.preventDefault();
      show(index + step);
    }
  };
  function show(n) {
    if (closed) return;
    stage?.abort();
    // Take ownership of an in-flight read as well as a finished one. Retry a failed read on demand.
    const pending = ahead.get(n);
    ahead.delete(n);
    stage = pending?.controller ?? new AbortController();
    const { signal } = stage;
    const portrait = pending
      ? pending.portrait.then((image) => image ?? readFront(n, signal))
      : readFront(n, signal);
    index = n;
    ready = false;
    const { card, badge } = batch[n];
    const kind = kindFor(card.grade),
      secret = kind === 'secret';
    const [name, caption] = card[t.lang] ?? card.en;
    const title = el('h2', 'title');
    const phrase = el('p', 'phrase');
    const label = el('span', 'rank');
    const heading = el('div', 'label', el('i', 'ear'), label, el('i', 'ear'));
    const copy = el('section', 'copy', heading, title, phrase);
    copy.setAttribute('aria-live', 'polite');
    copy.setAttribute('aria-atomic', 'true');
    const halo = canvas('halo', 1080, 840),
      glint = canvas('glint', 1080, 840);
    const seal = canvas('seal', 560),
      relief = canvas('relief', 648);
    const surface = button('object', t.flip, null, relief);
    surface.disabled = true;
    surface.style.opacity = '0';
    const piece = el('div', 'piece', surface, seal);
    const status = el('div', 'status', loading);
    status.setAttribute('role', 'status');
    const again = button('again', replay, play, icon('replay'));
    const facts = el('section', 'facts');
    const detail = button('detail', more, () => expand(facts.hidden), el('span', 'toggle', more), icon('expand'));
    const next = button(
      'next',
      t.next,
      () => show(n + 1),
      t.next + '  ' + (n + 1) + ' / ' + batch.length,
      icon('next')
    );
    next.hidden = n + 1 === batch.length;
    const actions = el('section', 'actions', detail, next);
    detail.setAttribute('aria-expanded', 'false');
    facts.hidden = copy.hidden = actions.hidden = again.hidden = seal.hidden = status.hidden = true;
    dialog.dataset.kind = kind;
    dialog.setAttribute('aria-label', newBadge);
    cardView.replaceChildren(
      el('div', 'sky'),
      el('div', 'paper'),
      halo,
      piece,
      glint,
      again,
      status,
      copy,
      actions,
      facts
    );
    dialog.scrollTop = 0;
    close.focus({ preventScroll: true });
    const model = prepare(surface, relief, { id: card.id, art, portrait, signal, t, reducedMotion: reduced.matches });
    readAhead(n);
    let frame, confirmation, started, paused, settled, portraitReady = false;
    // Skip the loading message on quick opens. A sealed surprise stays anonymous on slow ones.
    const sealedAt = 0.44;
    const waiting = setTimeout(() => {
      night(seal, sealedAt);
      seal.hidden = status.hidden = false;
    }, 300);
    function cancel() {
      clearTimeout(waiting);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(confirmation);
      confirmation = undefined;
    }
    signal.addEventListener('abort', cancel, { once: true });
    function expand(open) {
      detail.setAttribute('aria-expanded', String(open));
      detail.setAttribute('aria-label', open ? less : more);
      detail.firstChild.textContent = open ? less : more;
      facts.hidden = !open;
      facts.replaceChildren();
      if (open) {
        const reason = card.reason?.[t.lang] ?? card.reason?.en;
        const rule = badge.legacy ? t.currentRule : secret ? t.unlock + ' · ' + t.onlyYou : t.requirement;
        if (reason) facts.append(el('h3', 'rule', rule), el('p', 'text', reason));
        const date = new Intl.DateTimeFormat(t.lang, { dateStyle: 'long' }).format(new Date(badge.earnedAt));
        const source = t[badge.legacy ? 'legacy' : card.source];
        facts.append(el('p', 'date', [t.date.replace('{date}', date), source].filter(Boolean).join(' · ')));
      }
      dialog.scrollTop = open ? dialog.scrollHeight : 0;
    }
    function play() {
      if (signal.aborted) return;
      cancel();
      ready = settled = false;
      model.start();
      expand(false);
      label.textContent = title.textContent = phrase.textContent = '';
      dialog.setAttribute('aria-label', newBadge);
      piece.style.setProperty('--ou-presence', 0);
      surface.style.opacity = '0';
      const sealed = secret && !status.hidden;
      status.hidden = true;
      copy.hidden = actions.hidden = again.hidden = false;
      actions.inert = true;
      const now = performance.now();
      started = now - (sealed ? sealedAt * 1000 : 0);
      paused = document.hidden ? now : null;
      if (paused == null) frame = requestAnimationFrame(draw);
    }
    function draw(now) {
      if (signal.aborted || !dialog.open || paused != null) return;
      const elapsed = Math.max(0, (now - started) / 1000);
      const time = reduced.matches ? 4.2 : Math.min(elapsed, 4.2);
      const pose = revealPose(time, kind);
      light(halo, glint, time, kind);
      seal.hidden = !pose.sealed;
      if (pose.sealed) {
        night(seal, time, pose.opening);
        seal.style.opacity = String(pose.sealOpacity);
        seal.style.transform = 'scale(' + pose.sealSize + ')';
      }
      if (!settled) {
        piece.style.setProperty('--ou-presence', String(pose.presence));
        if (!pose.settled) model.present(pose);
        else {
          settled = true;
          model.finish();
        }
      }
      if (pose.title > 0 && !title.textContent) {
        label.textContent = secret ? surprise : rank.replace('{grade}', t.grades[card.grade]);
        title.textContent = name;
        // Keep short clauses together when wrapping Chinese captions on narrow cards.
        const clauses = t.lang === 'zh' ? caption.split(/(?<=[，。])/u).filter(Boolean) : [];
        if (clauses.length === 2 && clauses.every((part) => part.length <= 21)) {
          phrase.replaceChildren(...clauses.map((part) => el('span', 'line', part)));
        } else phrase.textContent = caption;
        const number = badge.serial ? 'Nº ' + String(badge.serial).padStart(2, '0') : '';
        const inscription = [number, badge.timecode].filter(Boolean).join('   ·   ');
        if (inscription) phrase.append(el('span', 'serial', inscription));
        dialog.setAttribute('aria-label', label.textContent + ' · ' + name);
      }
      lift(heading, pose.label);
      lift(title, pose.title);
      lift(phrase, pose.caption);
      lift(actions, pose.actions);
      // Allow the browser to paint the portrait before marking it seen, even with reduced motion.
      if (portraitReady && settled && pose.title === 1 && !ready && confirmation == null && !document.hidden) {
        confirmation = requestAnimationFrame(() => {
          confirmation = undefined;
          if (signal.aborted || !dialog.open || document.hidden) return;
          ready = true;
          model.enable();
          actions.inert = false;
          if (!announced.has(card.id)) {
            announced.add(card.id);
            onReveal?.(card.id);
          }
        });
      }
      if (time < 4.2 && !signal.aborted) frame = requestAnimationFrame(draw);
    }
    document.addEventListener(
      'visibilitychange',
      () => {
        if (started == null) return;
        if (document.hidden) {
          cancel();
          paused = performance.now();
        } else if (paused != null) {
          started += performance.now() - paused;
          paused = null;
          frame = requestAnimationFrame(draw);
        }
      },
      { signal }
    );
    // The notice already showed this photograph. Start with it, but never acknowledge a thumbnail.
    if (preview && items[0] === batch[n] && !secret) {
      picture(preview, signal).then((image) => {
        if (signal.aborted || portraitReady) return;
        model.showFront(image);
        play();
      }).catch(() => {});
    }
    portrait
      .then((image) => {
        if (signal.aborted) return;
        model.showFront(image);
        portraitReady = true;
        if (started == null) play();
        else if (settled) {
          // Reduced motion or a slow portrait can leave no more frames scheduled.
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(draw);
        }
      })
      .catch(() => {
        if (signal.aborted) return;
        stage.abort();
        piece.hidden = copy.hidden = actions.hidden = again.hidden = true;
        status.hidden = false;
        dialog.setAttribute('aria-label', newBadge);
        status.replaceChildren(
          el('p', 'failure', t.fail),
          button('retry', t.retry, () => show(n), t.retry)
        );
        if (!next.hidden) status.append(next);
        ready = true;
      });
  }
  document.body.append(dialog);
  dialog.showModal();
  show(0);
  return destroy;
}

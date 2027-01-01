// Both viewers use the existing video element. No second stream, tracking or saved viewing history.
/** @param {Document} doc */
export function attachPlayer(doc) {
  const el = id => doc.getElementById(id);
  const win = doc.defaultView, root = doc.documentElement, film = el('film'), bar = el('playerBar');
  const toggle = el('togglePlay'), backward = el('rewind'), forward = el('forward');
  const seek = el('seek'), rail = el('timeRail'), preview = el('scrubTime');
  const volume = el('volume'), mute = el('mute'), full = el('full'), pip = el('pip');
  const rate = el('rate'), menu = el('rates'), feedback = el('feedback');
  const options = Array.from(menu.querySelectorAll('button'));
  const clamp = (value, limit = 1) => Math.max(0, Math.min(value, limit));
  const duration = () => Number.isFinite(film.duration) ? film.duration : 0;
  const interval = () => duration() < 10 ? 1 : duration() < 30 ? 5 : 10;
  const active = () => !bar.hidden && !film.hidden && el('end').hidden;
  const fullscreen = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement || film.webkitDisplayingFullscreen);
  const floating = () => doc.pictureInPictureElement === film;
  const zh = () => root.lang.startsWith('zh');
  const word = (cn, en) => zh() ? cn : en;
  const label = (node, text, key) => {
    node.setAttribute('aria-label', text);
    node.title = text + (key ? ' (' + key + ')' : '');
  };
  const pressed = (node, state) => node.setAttribute('aria-pressed', String(state));
  let idleTimer, noticeTimer, clickTimer, frame, dragging = false, wasPlaying = false;
  let idle = false, pointerType = '', savedVolume = 1, lastTap = 0, lastSide = 0;
  let holding = false, keyboard = false, hover = false;

  function clock(seconds) {
    const t = Math.max(0, Math.floor(seconds || 0));
    const pad = n => String(n).padStart(2, '0');
    return (t >= 3600 ? Math.floor(t / 3600) + ':' + pad(Math.floor(t / 60) % 60) : Math.floor(t / 60)) + ':' + pad(t % 60);
  }
  function progress(time) {
    const max = duration();
    const ratio = max ? clamp(time / max) : 0;
    rail.style.setProperty('--head', (ratio * 100) + '%');
    const text = clock(time);
    if (el('elapsed').textContent !== text) {
      el('elapsed').textContent = text;
      seek.setAttribute('aria-valuetext', text + ' / ' + clock(max));
    }
  }
  function tick() {
    frame = undefined;
    if (!active() || dragging || idle) return;
    seek.value = String(film.currentTime || 0);
    progress(film.currentTime || 0);
    if (!film.paused && !film.ended) frame = win.requestAnimationFrame(tick);
  }
  function syncTime() {
    if (frame === undefined) tick();
  }
  function buffered() {
    const ranges = film.buffered, max = duration();
    let end = 0;
    for (let i = 0; max && i < ranges.length; i++) {
      if (ranges.start(i) <= film.currentTime + .15 && ranges.end(i) >= film.currentTime) end = ranges.end(i);
    }
    el('loaded').style.width = (max ? 100 * clamp(end / max) : 0) + '%';
  }
  function metadata() {
    if (!active()) return;
    const max = duration(), seconds = interval();
    seek.max = String(max);
    seek.disabled = forward.disabled = backward.disabled = !max;
    el('duration').textContent = clock(max);
    el('prevStep').textContent = el('nextStep').textContent = String(seconds);
    label(backward, word('后退 ' + seconds + ' 秒', 'Back ' + seconds + 's'));
    label(forward, word('快进 ' + seconds + ' 秒', 'Forward ' + seconds + 's'));
    seek.setAttribute('aria-valuetext', clock(film.currentTime) + ' / ' + clock(max));
    syncTime();
    buffered();
    displayMode();
  }
  function fade(manual = false) {
    if (!active() || (!manual && film.paused) || !menu.hidden || dragging || holding || hover ||
        !el('buffer').hidden || keyboard || el('share')?.open) return;
    idle = true;
    root.classList.add('idle');
    preview.hidden = true;
  }
  function wake() {
    if (!active()) return;
    idle = false;
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    if (!film.paused) idleTimer = setTimeout(fade, 2800);
    syncTime();
  }
  function notify(text) {
    if (!active()) return;
    wake();
    feedback.hidden = false;
    feedback.textContent = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { feedback.hidden = true; }, 900);
  }
  function playback() {
    if (!active()) return;
    pressed(toggle, !film.paused);
    label(toggle, film.paused ? word('播放', 'Play') : word('暂停', 'Pause'), 'K');
    wake();
  }
  function start() {
    film.play().catch(error => {
      if (!active() || error.name === 'AbortError') return;
      playback();
      if (!film.error) notify(word('请点播放继续', 'Press play to continue'));
    });
  }
  function toggleFilm() {
    if (!active() || dragging) return;
    if (film.paused) start();
    else film.pause();
    wake();
  }
  function jump(time) {
    if (!duration() || !active()) return;
    film.currentTime = clamp(time, duration());
    progress(film.currentTime);
    wake();
    buffered();
  }
  function skip(delta) {
    jump(film.currentTime + delta);
    notify((delta > 0 ? '+' : '−') + Math.abs(delta) + word(' 秒', 's'));
  }
  function sound() {
    if (!active()) return;
    const silent = film.muted || film.volume === 0;
    const current = silent ? 0 : film.volume;
    if (current) savedVolume = current;
    volume.value = String(current);
    el('volumeRail').style.setProperty('--head', (current * 100) + '%');
    volume.setAttribute('aria-valuetext', Math.round(current * 100) + '%');
    pressed(mute, silent);
    label(mute, silent ? word('取消静音', 'Unmute') : word('静音', 'Mute'), 'M');
  }
  function changeVolume(value) {
    const v = clamp(value);
    film.volume = v;
    film.muted = v === 0;
    sound();
    wake();
  }
  function silence() {
    if (!film.volume) changeVolume(savedVolume);
    else film.muted = !film.muted;
    sound();
    wake();
  }
  function speed() {
    const current = film.playbackRate;
    for (const item of options) {
      const selected = Number(item.value) === current;
      item.setAttribute('aria-checked', String(selected));
      if (selected) rate.textContent = item.textContent;
    }
    label(rate, word('播放速度', 'Playback speed') + ' ' + rate.textContent);
  }
  function closeMenu(focus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    rate.setAttribute('aria-expanded', 'false');
    if (focus) rate.focus({ preventScroll:true });
    wake();
  }
  function displayMode() {
    const wide = fullscreen(), small = floating();
    pressed(full, wide);
    pressed(pip, small);
    label(full, wide ? word('退出全屏', 'Exit fullscreen') : word('全屏', 'Fullscreen'), 'F');
    label(pip, small ? word('退出画中画', 'Exit picture in picture') : word('画中画', 'Picture in picture'));
    full.hidden = !(doc.fullscreenEnabled || doc.webkitFullscreenEnabled || film.webkitSupportsFullscreen);
    pip.hidden = !(doc.pictureInPictureEnabled && film.requestPictureInPicture && !film.disablePictureInPicture);
  }
  async function leaveFull() {
    if (doc.fullscreenElement) await doc.exitFullscreen();
    else if (doc.webkitFullscreenElement) await doc.webkitExitFullscreen();
    else if (film.webkitDisplayingFullscreen) film.webkitExitFullscreen();
  }
  async function expandFilm() {
    if (full.hidden || !active()) return;
    try {
      if (fullscreen()) await leaveFull();
      else if (doc.fullscreenEnabled) await root.requestFullscreen();
      else if (doc.webkitFullscreenEnabled) await root.webkitRequestFullscreen();
      else film.webkitEnterFullscreen();
    } catch { notify(word('当前浏览器无法全屏', 'Fullscreen unavailable')); }
    displayMode();
    wake();
  }
  pip.onclick = async () => {
    try {
      if (floating()) await doc.exitPictureInPicture();
      else await film.requestPictureInPicture();
    } catch { notify(word('当前浏览器无法使用画中画', 'Picture in picture unavailable')); }
    wake();
  };
  full.onclick = expandFilm;
  toggle.onclick = toggleFilm;
  backward.onclick = () => skip(-interval());
  forward.onclick = () => skip(interval());
  mute.onclick = silence;
  volume.oninput = () => changeVolume(Number(volume.value));
  function dragVolume(event) {
    const bounds = volume.getBoundingClientRect();
    if (bounds.width) changeVolume((event.clientX - bounds.left) / bounds.width);
  }
  volume.onpointerdown = event => {
    if (event.button || !event.isPrimary) return;
    event.preventDefault();
    volume.focus({ preventScroll:true });
    volume.setPointerCapture(event.pointerId);
    dragVolume(event);
  };
  volume.onpointermove = volume.onpointerup = event => {
    if (volume.hasPointerCapture(event.pointerId)) dragVolume(event);
  };
  rate.onclick = () => {
    if (!menu.hidden) return closeMenu(true);
    menu.hidden = false;
    rate.setAttribute('aria-expanded','true');
    options.find(item => Number(item.value) === film.playbackRate)?.focus();
    wake();
  };
  for (const item of options) item.onclick = () => {
    film.playbackRate = film.defaultPlaybackRate = Number(item.value);
    speed();
    closeMenu(true);
  };
  menu.onkeydown = event => {
    const dir = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    event.preventDefault();
    options[(options.indexOf(doc.activeElement) + dir + options.length) % options.length].focus();
  };
  function showTime(ratio) {
    if (!duration()) return;
    preview.textContent = clock(duration() * ratio);
    preview.hidden = false;
    preview.style.left = 'clamp(24px, ' + 100 * ratio + '%, 100% - 24px)';
  }
  // While dragging, preview the target locally. Commit once, avoiding a burst of range requests.
  seek.onpointerdown = event => {
    if (!duration() || event.button !== 0 || event.isPrimary === false) return;
    // WebKit does not always forward captured drags to a range's native thumb.
    event.preventDefault?.();
    seek.focus({ preventScroll:true });
    dragging = true;
    wasPlaying = !film.paused;
    rail.classList.add('dragging');
    if (wasPlaying) film.pause();
    seek.setPointerCapture?.(event.pointerId);
    followSeek(event);
    wake();
  };
  seek.oninput = () => {
    const time = Number(seek.value);
    if (!dragging) return jump(time);
    progress(time);
    showTime(time / duration());
  };
  function finishSeek(commit) {
    if (!dragging) return;
    dragging = false;
    rail.classList.remove('dragging');
    preview.hidden = true;
    if (!active()) return;
    if (commit) {
      const target = Number(seek.value);
      // Do not let play() at the exact end restart the movie without the viewer's consent.
      jump(Math.min(target, Math.max(0, duration() - .05)));
    }
    if (wasPlaying && !el('share')?.open) start();
    wake();
  }
  function followSeek(event) {
    if (!dragging || !Number.isFinite(event?.clientX)) return;
    const bounds = rail.getBoundingClientRect();
    const ratio = clamp((event.clientX - bounds.left) / bounds.width);
    seek.value = String(ratio * duration());
    progress(ratio * duration());
    showTime(ratio);
  }
  seek.onpointerup = event => {
    if (event?.isPrimary === false) return;
    followSeek(event);
    finishSeek(true);
  };
  seek.onpointercancel = seek.onlostpointercapture = () => finishSeek(false);
  seek.onpointermove = event => {
    if (event.isPrimary === false) return;
    if (dragging) return followSeek(event);
    if (event.pointerType === 'touch') return;
    const bounds = rail.getBoundingClientRect();
    showTime(clamp((event.clientX - bounds.left) / bounds.width));
  };
  seek.onpointerleave = () => { if (!dragging) preview.hidden = true; };
  function closeOnOutside(event) {
    if (!menu.hidden && !menu.contains(event.target) && !rate.contains(event.target)) closeMenu();
  }
  doc.addEventListener('pointerdown', event => {
    if (!active()) return;
    keyboard = false;
    pointerType = event.pointerType;
    if (pointerType === 'touch') hover = false;
    holding = true;
    if (event.target !== film) wake();
  });
  doc.addEventListener('click', closeOnOutside);
  doc.addEventListener('focusin', event => {
    if (!active()) return;
    if (keyboard || event.target !== film) wake();
    if (keyboard) closeOnOutside(event);
  });
  for (const name of ['pointerup', 'pointercancel']) doc.addEventListener(name, () => {
    holding = false;
    if (!idle) wake();
  });
  doc.addEventListener('pointermove', event => {
    if (!active() || event.pointerType === 'touch') return;
    keyboard = false;
    hover = bar.contains(event.target) || el('backCover').contains(event.target) || !!el('offer')?.contains(event.target);
    wake();
  });
  doc.addEventListener('pointerleave', () => { hover = false; if (!idle) wake(); });
  film.onclick = event => {
    if (!active() || !menu.hidden) return;
    if (pointerType === 'touch') {
      const side = event.clientX / film.clientWidth;
      const direction = side < .33 ? -1 : side > .67 ? 1 : 0;
      const now = Date.now();
      if (direction && direction === lastSide && now - lastTap < 320) {
        lastTap = 0;
        skip(direction * interval());
      } else {
        lastTap = now;
        lastSide = direction;
        if (idle) wake();
        else fade(true);
      }
    } else {
      clearTimeout(clickTimer);
      if (event.detail === 2 && !full.hidden) void expandFilm();
      else clickTimer = setTimeout(() => { if (!el('share')?.open) toggleFilm(); }, 210);
    }
  };
  doc.addEventListener('keydown', event => {
    if (!active() || event.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        el('share')?.open || event.target?.isContentEditable) return;
    const key = event.key.toLowerCase();
    if (key === 'tab') { keyboard = true; wake(); return; }
    if (!menu.hidden) {
      if (key === 'escape') { event.preventDefault(); closeMenu(true); }
      return;
    }
    if (event.target === volume && /^(arrow|home$|end$)/.test(key)) return;
    if (event.target?.closest?.('textarea,select,input:not([type=range]),[contenteditable=true]')) return;
    if (key === ' ' && keyboard && event.target?.closest?.('button,a')) return;
    if (event.repeat && [' ', 'k', 'm', 'f'].includes(key)) { event.preventDefault(); return; }
    if (key === ' ' || key === 'k') toggleFilm();
    else if (key === 'm') silence();
    else if (key === 'f') void expandFilm();
    else if (key === 'arrowleft' || key === 'arrowright') skip(key === 'arrowleft' ? -5 : 5);
    else if (key === 'j' || key === 'l') skip(key === 'j' ? -10 : 10);
    else if (key === 'arrowup' || key === 'arrowdown') {
      changeVolume((film.muted ? 0 : film.volume) + (key === 'arrowup' ? .05 : -.05));
      notify(Math.round(film.volume * 100) + '%');
    } else if (key === 'home' || key === 'end') jump(key === 'home' ? 0 : duration());
    else if (/^[0-9]$/.test(key)) jump(Number(key) * duration() / 10);
    else return;
    event.preventDefault();
    wake();
  });
  for (const name of ['play', 'pause', 'playing', 'waiting', 'seeked']) film.addEventListener(name, playback);
  for (const name of ['progress', 'seeked']) film.addEventListener(name, () => { if (active()) buffered(); });
  for (const name of ['enterpictureinpicture', 'leavepictureinpicture', 'webkitendfullscreen']) film.addEventListener(name, displayMode);
  for (const name of ['fullscreenchange','webkitfullscreenchange']) doc.addEventListener(name, displayMode);
  film.addEventListener('timeupdate', syncTime);
  film.addEventListener('durationchange', metadata);
  film.addEventListener('volumechange', sound);
  film.addEventListener('ratechange', speed);

  function enter() {
    if (!bar.hidden) return wake();
    bar.hidden = false;
    film.controls = false;
    root.classList.add('watching');
    label(bar, word('影片播放控制', 'Playback controls'));
    label(seek, word('播放进度', 'Seek'));
    label(volume, word('音量', 'Volume'));
    el('ratesLabel').textContent = word('播放速度', 'Playback speed');
    menu.setAttribute('aria-label', el('ratesLabel').textContent);
    metadata();
    speed();
    sound();
    playback();
  }
  function leave() {
    if (bar.hidden) return;
    bar.hidden = true;
    closeMenu();
    if (fullscreen()) leaveFull().catch(() => {});
    if (floating()) doc.exitPictureInPicture().catch(() => {});
    clearTimeout(idleTimer);
    clearTimeout(noticeTimer);
    clearTimeout(clickTimer);
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    frame = undefined;
    lastTap = 0;
    preview.hidden = feedback.hidden = true;
    dragging = hover = keyboard = holding = idle = false;
    rail.classList.remove('dragging');
    root.classList.remove('watching');
    root.classList.remove('idle');
  }
  return { enter, leave };
}

/** Runs in the selected creator document's isolated world. Never press Enter,
 * invoke form submission, change visibility, or supply a path to a web script. */
export function uploadPage(action, input = {}, receipt) {
  const blocked = { status: 'blocked' }, waiting = { status: 'waiting' };
  const video = '.semi-tabs-pane-active [class*="container-drag-"] > input[type="file"][accept*="video" i]';
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const visible = el => el && !el.closest('[inert],[hidden],[aria-hidden="true"]') &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0 &&
    el.getBoundingClientRect().height > 0;
  const shown = (selector, root) => all(selector, root).filter(visible);
  const enabled = el => el.isConnected && !el.matches(':disabled,[readonly]') && !el.closest('[inert],[aria-disabled="true"],.disabled');
  function exposed(el) {
    if (!visible(el) || !enabled(el)) return false;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const rect = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  }
  const text = el => el.innerText.trim();
  const { filename, title = '', body = '', tags = '' } = input;
  if (window !== window.top || location.origin !== 'https://creator.douyin.com' || location.hash ||
      !filename || /[\\/]/.test(filename)) return blocked;
  const start = /^\/creator-micro\/content\/upload\/?$/.test(location.pathname) && !location.search;
  const compose = /^\/creator-micro\/content\/(?:publish|post\/video)\/?$/.test(location.pathname) &&
    (!location.search || location.search === '?enter_from=publish_page');
  if (!start && !compose) return blocked;
  const verification = '.uc-ui-verify_sms-verify_button,[id*=captcha],iframe[src*=captcha],input[placeholder*=验证码]';
  const login = shown('[class*="login"],[class*="verify"],[role="dialog"],.semi-modal');
  if (shown(verification).length || login.some(el => /扫码登录|验证码登录|请完成安全验证/.test(text(el)))) return { status: 'verification' };
  const dialogs = shown('[role="dialog"],.semi-modal,.dy-creator-content-modal,[aria-modal="true"],.shepherd-element');
  const titles = shown('input[placeholder*="作品标题"]').filter(el => el.type === 'text');
  const editors = shown('div.zone-container[contenteditable="true"]');
  const files = all('input[type="file"][accept*="video" i]').flatMap(el => [...el.files]);
  if (action === 'probe' || action === 'video') {
    if (!start || dialogs.length || titles.length || editors.length || files.length) return { status: 'occupied' };
    const candidates = all(video);
    if (!candidates.length) return waiting;
    const el = candidates[0], drop = el.parentElement;
    if (candidates.length !== 1 || !enabled(el) || el.multiple || el.webkitdirectory || !visible(drop) ||
        !/上传视频/.test(text(drop)) || !/点击上传/.test(text(drop))) return blocked;
    const accept = el.accept.toLowerCase().split(',').map(item => item.trim());
    const ext = filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
    if (!ext || !(accept.includes(ext) || (ext === '.mp4' && accept.includes('video/mp4'))) ||
        accept.some(s => !/^video\/[a-z0-9.*+-]+$|^\.[a-z0-9]+$/.test(s) || /^\.(?:jpe?g|png|webp|gif)$/.test(s))) return blocked;
    if (action === 'probe') return { status: 'ready' };
    return exposed(drop) ? { status: 'file', selector: video } : blocked;
  }
  if (!receipt?.video || receipt.video.name !== filename || files.length > 1 || files.some(f => f !== receipt.video)) return blocked;
  const progress = shown('[class*="long-card"],[class*="progress-div"],[class*="upload-status"]');
  const notices = shown('[role="alert"],.semi-toast-content,.semi-notification-content');
  const uploadFailed = element => /上传(?:失败|出错|异常)/.test(text(element)) || text(element).includes('文件解析失败');
  if (progress.some(uploadFailed) || notices.some(uploadFailed)) return blocked;
  if (start) return waiting;
  if (titles.length > 1 || editors.length > 1) return blocked;
  if (!titles.length || !editors.length) return waiting;
  const heading = titles[0], editor = editors[0];
  if (receipt.heading && (receipt.heading !== heading || receipt.editor !== editor)) return blocked;
  const panels = shown('.dy-creator-content-modal');
  const panel = panels[0];
  const clickable = el => !el.closest('a,form,[type="submit"],[form],[role=link]') &&
    !el.querySelector('a,input,button,textarea') && exposed(el);
  const portrait = input.coverRatio === '3:4' || input.portrait;
  const slot = input.portrait ? (receipt.vertical ??= {}) : receipt;
  const controls = vertical => shown('[class^="coverControl-"]').filter(el => {
    const value = text(el);
    const horizontal = /横封面\s*4[:：]3(?!\d)/.test(value);
    const upright = /竖封面\s*3[:：]4(?!\d)/.test(value);
    return vertical ? upright && !horizontal : horizontal && !upright;
  });
  const previews = vertical => controls(vertical).flatMap(el => all('[class^="cover-"] img', el)
    .filter(img => img.complete && img.naturalWidth > 0 && img.clientWidth >= 48).map(img => img.currentSrc).filter(Boolean));
  const saved = (part, vertical) => part?.prior && controls(vertical).length === 1 &&
    previews(vertical).some(src => !part.prior.has(src));
  const previewLabel = (el, vertical) => (vertical ? /竖封面预览[（(]3[:：]4[）)]/ : /横封面预览[（(]4[:：]3[）)]/).test(text(el));
  // The optional second step belongs only to our own confirmed landscape upload.
  if (action === 'cover' && input.coverSent && slot.finishing) {
    if (!panels.length) {
      if (dialogs.length) return blocked;
      if (input.dualCover && !saved(slot, portrait)) return waiting;
      return { status: 'confirmed' };
    }
    if (dialogs.some(d => !panels.some(p => d.contains(p) || p.contains(d)))) return blocked;
    if (panels.length === 1) {
      if (slot.setPortrait && previewLabel(panel, true) && !previewLabel(panel, false)) {
        return saved(slot, false) ? { status: 'confirmed', nextOpened: true } : waiting;
      }
      return panel === slot.panel ? waiting : blocked;
    }
    const prompt = panels.find(el => el.closest('.dy-creator-content-modal-confirm') &&
      el.querySelector('[class*="verticalSupoortDualCoverModal-"]'));
    if (portrait || !prompt || panels.length !== 2 || !panels.includes(slot.panel)) return blocked;
    if (!text(prompt).split('\n').some(line => line.trim() === '设置竖封面获更多流量')) return blocked;
    if (slot.declined || slot.setPortrait) return waiting;
    const buttons = shown('.dy-creator-content-modal-footer button', prompt);
    const skip = buttons.find(b => text(b) === '暂不设置');
    const set = buttons.find(b => text(b) === '设置竖封面');
    const next = input.dualCover ? set : skip;
    if (buttons.length !== 2 || !skip || !set || next.type !== 'button' || next.form || !clickable(next)) return blocked;
    if (input.dualCover) slot.setPortrait = true;
    else slot.declined = true;
    next.click();
    return waiting;
  }
  if (panels.length > 1 || dialogs.some(d => !panel || !(d.contains(panel) || panel.contains(d)))) return blocked;
  const stem = filename.replace(/\.[^.]+$/, '');
  const topics = [...new Set(tags.split(/[#＃\s,，、]+/).filter(Boolean))];
  const caption = [body.trim(), topics.map(t => '#' + t).join(' ')].filter(Boolean).join(' ');
  const currentBody = () => editor.innerText.replace(/\r\n?/g, '\n').trim().replace(/^\u200b|\u200b$/g, '').trim();
  const uploadComplete = element => /^(?:重新上传|上传(?:完成|成功))$/m.test(text(element));
  const uploadInProgress = element => /(?:上传|解析|处理)中/.test(text(element));
  const ready = progress.some(uploadComplete) && !progress.some(uploadInProgress);
  const verified = () => input.coverSent && !panel && saved(receipt, input.coverRatio === '3:4') &&
    (!input.dualCover || input.portrait && saved(receipt.vertical, true));
  const states = () => {
    const value = currentBody();
    const matches = value === caption;
    const defaultTitle = [filename, stem, ''].includes(heading.value);
    return {
      status: 'form', video: ready ? 'matched' : 'pending',
      ...(shown('[class^="detectItemTitle-"]').some(el => text(el) === '作品检测失败') ? { siteCheck: 'pending' } : {}),
      title: !title ? 'skip' : heading.value === title ? 'matched' : defaultTitle ? 'missing' : 'conflict',
      body: !body ? 'skip' : matches || value === body.trim() ? 'matched' : value ? 'conflict' : 'missing',
      tags: !topics.length ? 'skip' : matches && topics.every(tag =>
        shown('[data-topic],[class*="topic"],[class*="hashtag"]', editor).some(el => text(el) === '#' + tag)) ? 'matched' : 'pending',
      cover: !input.cover ? 'skip' : verified() ? 'matched' : input.coverSent ? 'pending' : 'missing',
    };
  };
  const before = states();
  if (action === 'verify') return before;
  if (Object.values(before).includes('conflict')) return action === 'fields' ? before : blocked;
  if (action === 'fields') {
    if (panel || (currentBody() && currentBody() !== caption && currentBody() !== body.trim()) ||
        editor.querySelector('img,video,[contenteditable=false]') || [heading,editor].includes(document.activeElement)) return blocked;
    receipt.heading = heading;
    receipt.editor = editor;
    if (title && before.title === 'missing' && enabled(heading) && (heading.maxLength < 0 || title.length <= heading.maxLength)) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(heading, title);
      heading.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: title }));
      heading.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (caption && !currentBody() && exposed(editor) && !editor.querySelector('img,video,[contenteditable=false]')) {
      editor.focus({ preventScroll: true });
      if (document.activeElement === editor && !currentBody()) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
        document.execCommand('insertText', false, caption);
        if (document.activeElement === editor) editor.blur();
      }
    }
    return states();
  }
  if (action !== 'cover' || !input.cover || !receipt.heading) return blocked;
  if (input.coverRatio && !['4:3', '3:4'].includes(input.coverRatio)) return blocked;
  if (input.portrait && !saved(receipt, false)) return blocked;
  if (!panel) {
    if (!ready || input.coverOpened || input.coverSent) return waiting;
    const choices = controls(portrait);
    if (choices.length > 1 || ((input.coverRatio || portrait) && !choices.length)) return blocked;
    const entries = choices
      .flatMap(el => shown('[class^="cover-"] [class^="title-"]', el))
      .filter(el => !el.children.length && text(el) === '选择封面');
    if (!entries.length) return waiting;
    if (entries.length !== 1 || !clickable(entries[0])) return blocked;
    entries[0].click();
    return { status: 'opened' };
  }
  if (!input.coverOpened || (slot.panel && slot.panel !== panel) || previewLabel(panel, !portrait)) return blocked;
  if (!previewLabel(panel, portrait)) return waiting;
  const selector = '.dy-creator-content-modal .semi-upload:has(.semi-upload-drag-area-main-text) input.semi-upload-hidden-input[type=file]';
  const targets = all(selector);
  if (!targets.length) return waiting;
  const el = targets[0];
  if (targets.length !== 1 || !panel.contains(el) || el.webkitdirectory ||
      !/(?:^|,)\s*(?:image\/(?:jpeg|\*)|\.jpe?g)\s*(?:,|$)/i.test(el.accept) || /video|\.(?:mp4|mov)/i.test(el.accept)) return blocked;
  const upload = el.closest('.semi-upload');
  const box = upload.parentElement;
  const thumb = () => shown('[class^="bg-"]', box).some(el => /^url\("data:image\/(?:jpeg|png|webp);base64,/.test(el.style.backgroundImage));
  if (!input.coverSent) {
    // The transparent Semi drop target sits over the visible “上传封面” tile.
    if (thumb() || !enabled(el) || el.files.length || !exposed(box) || !/上传封面/.test(text(box))) return blocked;
    const bounds = box.getBoundingClientRect();
    if (!upload.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))) return blocked;
    if (slot.input && slot.input !== el) return blocked;
    slot.input = el;
    slot.panel = panel;
    slot.prior = new Set(previews(portrait));
    return { status: 'file', selector };
  }
  // Semi replaces its file input on change. The original node still holds the exact
  // File. Require the replacement to be empty and wait for the uploaded tile preview.
  const file = input.portrait ? receipt.portrait : receipt.cover;
  if (!file || slot.input?.files.length !== 1 || slot.input.files[0] !== file ||
      file.type !== 'image/jpeg' || (el !== slot.input && (slot.input.isConnected || el.files.length))) return blocked;
  if (!thumb() || shown('.semi-spin:not(.semi-spin-hidden),[aria-busy=true]', panel).length) return waiting;
  if (!slot.previewSeen) { slot.previewSeen = true; return waiting; }
  const done = shown('button', panel).filter(b => text(b) === '完成');
  if (done.length !== 1 || done[0].type !== 'button' || done[0].form || !clickable(done[0])) return blocked;
  slot.finishing = true;
  done[0].click();
  return waiting;
}

// The new-note form stays in the upload document. Only dismiss its specific
// cover tour, open the current video's cover and apply the selected preview.
export function uploadPage(action, input = {}, receipt) {
  const blocked = { status: 'blocked' }, waiting = { status: 'waiting' };
  const { filename, title = '', body = '', tags = '' } = input;
  if (window !== window.top || location.origin !== 'https://creator.xiaohongshu.com' ||
      !/^\/publish\/publish\/?$/.test(location.pathname) || location.search || location.hash ||
      !filename || /[\\/]/.test(filename)) return blocked;
  const all = (query, root = document) => [...root.querySelectorAll(query)];
  const visible = el => !!el?.isConnected && !el.closest('[inert],[hidden],[aria-hidden=true]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const shown = (query, root) => all(query, root).filter(visible);
  const enabled = el => el.isConnected && !el.matches(':disabled,[readonly]') && !el.closest('[inert],[aria-disabled=true],.disabled');
  const exposed = el => {
    if (!visible(el) || !enabled(el)) return false;
    // A fixed bottom action strip can cover an editor that is technically
    // inside the viewport. Center it, then verify the target is unobstructed.
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  };
  function button(root, label) {
    const matches = shown('button[type=button]', root).filter(el => el.innerText.trim() === label);
    const el = matches[0];
    return matches.length === 1 && !el.form && !el.closest('a,form,[role=link],[form],[contenteditable]') &&
      !el.querySelector('a,button,input,textarea') && exposed(el) ? el : null;
  }
  const video = 'input.upload-input[type=file]:not(.cover-modal input)';
  const candidates = all(video);
  const titles = shown('.d-input input[placeholder*="标题"]').filter(el => el.type === 'text');
  const editors = shown('.tiptap.ProseMirror[contenteditable=true],.ql-editor[contenteditable=true]');
  if (shown('[id*=captcha],iframe[src*=captcha],input[placeholder*=验证码],.login-container').length) return { status: 'verification' };
  const dialogs = shown('[role=dialog],[aria-modal=true],.d-modal,.cover-dialog');
  if (action === 'probe' || action === 'video') {
    if (dialogs.length || titles.length || editors.length || all('input[type=file]').some(el => el.files.length) ||
        shown('[contenteditable=true],.upload-status,.video-cover').length) return { status: 'occupied' };
    if (!candidates.length) return waiting;
    const el = candidates[0];
    const drop = el.closest('.upload-wrapper,.upload-content,.upload-container');
    const ext = filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
    const types = el.accept.toLowerCase().split(',').map(t => t.trim());
    if (candidates.length !== 1 || !enabled(el) || el.multiple || el.webkitdirectory ||
        !ext || !/^\.(?:mp4|mov|m4v|webm|avi|mkv)$/.test(ext) ||
        !(types.includes(ext) || types.includes('video/*') || (ext === '.mp4' && types.includes('video/mp4'))) ||
        types.some(t => !/^video\/[\w.*+-]+$|^\.(?:mp4|mov|m4v|webm|avi|mkv|flv|f4v|rm|rmvb|wmv|mpg|mpeg|ts|3gp)$/.test(t)) ||
        !visible(drop) || !/上传视频|点击上传/.test(drop.innerText)) return blocked;
    if (action === 'probe') return { status: 'ready' };
    if (!exposed(drop)) return blocked;
    receipt.input = el;
    return { status: 'file', selector: video };
  }

  if (!receipt?.video || receipt.video.name !== filename || receipt.input.files[0] !== receipt.video ||
      candidates.some(el => el !== receipt.input && el.files.length)) return blocked;
  const media = '.publish-page-content-media';
  const progress = shown('.upload-status,.upload-progress,.video-upload-status,' + media + ' .preview-new .stage');
  if ([...progress, ...shown('.d-toast,[role=alert]')].some(el => /上传失败|解析失败|上传出错/.test(el.innerText))) return blocked;
  if (titles.length > 1 || editors.length > 1 || dialogs.length > 1) return blocked;
  if (!titles.length || !editors.length) return waiting;
  const heading = titles[0], editor = editors[0], panel = dialogs[0];
  if (receipt.heading && (receipt.heading !== heading || receipt.editor !== editor)) return blocked;
  const topics = [...new Set(tags.split(/[#＃\s,，、]+/).filter(Boolean))];
  const caption = [body.trim(), topics.map(t => '#' + t).join(' ')].filter(Boolean).join(' ');
  const content = () => editor.innerText.replace(/\r\n?/g, '\n').trim().replace(/^\u200b|\u200b$/g, '').trim();
  const names = shown(media + ' .cover-container .preview-new .left .name');
  const actions = shown(media + ' .video-plugin-title-action');
  if (names.length > 1 || actions.length > 1 || names.some(el => el.innerText.trim() !== filename)) return blocked;
  if (receipt.name && (names[0] !== receipt.name || actions[0] !== receipt.action)) return blocked;
  const stillProcessing = element => /(?:上传|处理|转码)中/.test(element.innerText);
  const ready = names.length === 1 && actions[0]?.innerText.trim() === '重新上传' && !progress.some(stillProcessing);
  const covers = shown('.cover-plugin-preview .cover > .default');
  const currentCover = covers.length === 1 ? covers[0] : null;
  const previews = () => currentCover?.style.backgroundImage?.startsWith('url(') ? [currentCover.style.backgroundImage] : [];
  function states() {
    const current = content();
    const blank = ['', filename, filename.replace(/\.[^.]+$/, '')].includes(heading.value);
    const saved = receipt.applied && !panel && previews().some(src => !receipt.prior.has(src));
    return {
      status: 'form', video: ready ? 'matched' : 'pending',
      title: !title ? 'skip' : heading.value === title ? 'matched' : blank ? 'missing' : 'conflict',
      body: !body ? 'skip' : current === caption || current === body.trim() ? 'matched' : current ? 'conflict' : 'missing',
      tags: !topics.length ? 'skip' : current === caption && topics.every(tag =>
        shown('[data-topic],.topic', editor).some(el => el.innerText.trim() === '#' + tag)) ? 'matched' : 'pending',
      cover: !input.cover ? 'skip' : saved ? 'matched' : input.coverSent ? 'pending' : 'missing',
    };
  }
  const state = states();
  if (action === 'verify') return state;
  if (Object.values(state).includes('conflict')) return action === 'fields' ? state : blocked;
  if (action === 'fields') {
    if (!ready) return waiting;
    if (receipt.heading || content() || editor.querySelector('img,video,[contenteditable=false]') ||
        [heading, editor].includes(document.activeElement)) return blocked;
    if (panel) {
      if (!panel.matches('.cover-plugin-preview .pk-cover-panel .pk-cover-guide-popover[role=dialog]')) return blocked;
      if (receipt.closedTour) return waiting;
      const close = shown('.pk-cover-guide-close[aria-label="关闭PK封面新功能引导"]', panel);
      if (close.length !== 1 || close[0].tagName !== 'DIV' || close[0].closest('a,form,button,[role=link]') ||
          !exposed(close[0])) return blocked;
      receipt.closedTour = true;
      close[0].click();
      return waiting;
    }
    if (!exposed(heading) || !exposed(editor)) return blocked;
    receipt.name = names[0];
    receipt.action = actions[0];
    receipt.heading = heading;
    receipt.editor = editor;
    if (title && state.title === 'missing' && (heading.maxLength < 0 || title.length <= heading.maxLength)) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(heading, title);
      heading.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: title }));
      heading.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (caption && !content() && exposed(editor)) {
      editor.focus({ preventScroll: true });
      if (document.activeElement === editor && !content()) {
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

  if (action !== 'cover' || !input.cover || !receipt.heading || !ready) return blocked;
  if (!panel) {
    if (receipt.applied) return { status: 'confirmed' };
    if (input.coverOpened || input.coverSent) return waiting;
    if (!currentCover || !previews().length) return covers.length > 1 ? blocked : waiting;
    const plugin = currentCover.closest('.cover-plugin-preview');
    const label = shown('.cover-plugin-title', plugin);
    if (label.length !== 1 || label[0].innerText.trim() !== '设置封面' || !exposed(currentCover)) return blocked;
    if (receipt.tile && receipt.tile !== currentCover) return blocked;
    const entries = shown('div.cover-edit-entry', currentCover);
    if (!entries.length) {
      if (receipt.tile) return waiting;
      receipt.tile = currentCover;
      const rect = currentCover.getBoundingClientRect();
      return { status: 'hover', x: Math.floor(rect.left + rect.width / 2), y: Math.floor(rect.top + rect.height / 2) };
    }
    const edit = entries[0];
    if (entries.length !== 1 || edit.innerText.trim() !== '编辑封面' ||
        edit.closest('a,form,button,[role=link]') || edit.querySelector('a,button,input') || !exposed(edit)) return blocked;
    receipt.prior = new Set(previews());
    edit.click();
    return { status: 'opened' };
  }
  if (!input.coverOpened || !panel.matches('.d-modal.cover-modal') ||
      !shown(':scope > .d-space', panel).some(el => el.innerText.trim() === '设置封面') ||
      (receipt.panel && receipt.panel !== panel)) return blocked;
  if (receipt.applied) return waiting;
  const selector = '.d-modal.cover-modal .cover-container-video .cover-choose-container ' +
    '.upload-slot > label.upload-btn > input.upload-input[type=file][aria-label="上传封面图片"]';
  const targets = all(selector);
  const file = targets[0];
  const thumbs = shown('.cover-container-video .upload-slot > button.uploaded-thumbnail > img.uploaded-thumbnail-img', panel);
  if (!input.coverSent) {
    if (!targets.length) return waiting;
    const drop = file.closest('label.upload-btn');
    if (targets.length !== 1 || thumbs.length || !panel.contains(file) || !enabled(file) || file.multiple || file.webkitdirectory ||
        file.files.length || drop.innerText.trim() !== '上传' || !exposed(drop) ||
        !/(?:^|,)\s*(?:image\/(?:jpeg|\*)|\.jpe?g)\s*(?:,|$)/i.test(file.accept) ||
        /video|\.(mp4|mov)/i.test(file.accept)) return blocked;
    receipt.coverInput = file;
    receipt.panel = panel;
    return { status: 'file', selector };
  }
  // The site removes the file control once the image has been uploaded. The
  // detached node still holds our File. Only the replacement slot is evidence.
  if (!receipt.cover || receipt.coverInput.files[0] !== receipt.cover || receipt.cover.type !== 'image/jpeg' ||
      targets.some(el => el !== receipt.coverInput && el.files.length)) return blocked;
  if (thumbs.length > 1) return blocked;
  const thumb = thumbs[0];
  if (targets.length || receipt.coverInput.isConnected || !thumb?.complete || !thumb.naturalWidth ||
      !thumb.currentSrc || !exposed(thumb) ||
      shown('.cover-loading,.interaction-locked,.loading,[aria-busy=true]', panel).length) return waiting;
  if (receipt.seen !== thumb.currentSrc) { receipt.seen = thumb.currentSrc; return waiting; }
  const actionsArea = shown('.editor-panel .bottom .bottom-content', panel);
  const done = actionsArea.length === 1 && button(actionsArea[0], '完成');
  if (!done) return blocked;
  receipt.applied = true;
  done.click();
  return waiting;
}

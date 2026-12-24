/**
 * Serialized into an isolated world of a host-verified Bilibili upload frame. Keep this function
 * self-contained. Return only status codes and fixed selectors, never page text or a local path.
 * The native caller grants file access separately and at most once per file.
 */
export function uploadPage(action, input = {}, receipt) {
  const blocked = { status: 'blocked' };
  const waiting = { status: 'waiting' };
  const videoSelector = '.upload-wrp input[type="file"][accept*="mp4" i]';
  const panelSelector = ':is(.cover-editor, .cover-editor-wrap, .cover-editor-dialog, .cover-editor-modal, [role="dialog"]):has(.cover-editor-panel-canvas)';
  const sharedPicker = '.cover-editor-panel-select > .cover-upload.cover-editor-panel-select-item';
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const visible = node => node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0 &&
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !node.closest('[hidden], [inert], [aria-hidden="true"]');
  const shown = (selector, root) => all(selector, root).filter(visible);
  const enabled = node => node.isConnected && !node.matches(':disabled, [readonly]') &&
    !node.closest('[aria-disabled="true"], .disabled, [inert]');
  const unobstructed = node => {
    node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const rect = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  };
  const text = node => node.textContent.trim();
  const string = value => typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : '';
  const filename = string(input.filename);
  const stem = filename.replace(/\.[^.]+$/, '');
  const accept = node => node.accept.toLowerCase().split(',').map(part => part.trim());
  const title = string(input.title), body = string(input.body);
  const tags = [...new Set(string(input.tags).split(/[\s,，、#＃]+/).filter(Boolean))];

  // A child frame can stay interactive under a login gate or a verification prompt on its parent.
  const verifyGate = '.base-verify, .base-verify-bg, .risk-captcha, .sms-verify';
  const gates = '.geetest_panel, .geetest_panel_box, .bili-mini-login, .bili-login, .login-panel, .captcha-container, ' +
    'iframe[src*="captcha"], iframe[src*="passport.bilibili.com"], input[type="password"]';
  let childObscured = false;
  for (let view = window; ; view = view.parent) {
    const params = new URLSearchParams(view.location.search);
    for (const [key, value] of new URLSearchParams(view.location.hash.slice(1).replace(/^.*?\?/, ''))) params.append(key, value);
    for (const [key, value] of params) {
      if (/^(?:bvid|aid|archive_?id|draft_?id)$/i.test(key) || (/^type$/i.test(key) && /^edit$/i.test(value))) return blocked;
    }
    // A parent verification dialog itself obscures the iframe. Classify it before rejecting the obstruction.
    if (shown(verifyGate, view.document).length) return { status: 'verification' };
    if (childObscured || shown(gates, view.document).length) return blocked;
    if (view === view.top) break;
    const frame = view.frameElement;
    const parent = view.parent;
    if (!frame || !visible(frame)) return blocked;
    const rect = frame.getBoundingClientRect();
    const left = Math.max(0, rect.left), right = Math.min(parent.innerWidth, rect.right);
    const top = Math.max(0, rect.top), bottom = Math.min(parent.innerHeight, rect.bottom);
    if (right <= left || bottom <= top) return blocked;
    childObscured = parent.document.elementFromPoint((left + right) / 2, (top + bottom) / 2) !== frame;
  }

  const titles = shown('input[placeholder="请输入稿件标题"]').filter(node => node.type === 'text');
  const descriptions = shown('.desc-container div.ql-editor[contenteditable="true"], .desc-container textarea');
  const tagBoxes = shown('.tag-container input[placeholder*="标签"]').filter(node => node.type === 'text');
  const form = titles.length === 1 && (descriptions.length || tagBoxes.length);
  const files = all('input[type="file"]').filter(node => accept(node).some(v => v === '.mp4' || v.startsWith('video/')))
    .flatMap(node => Array.from(node.files));
  const rows = shown('.file-item, .video-upload-item, .upload-file-item');
  const panels = shown(panelSelector).filter(panel => !panel.parentElement?.closest(panelSelector));
  const modals = shown('[role="dialog"], [aria-modal="true"], .bcc-dialog, .batch-fill-dialog');
  if (modals.some(m => !panels.some(p => m === p || m.contains(p) || p.contains(m)))) return blocked;
  if (titles.length > 1 || descriptions.length > 1 || tagBoxes.length > 1 || panels.length > 1) return blocked;

  if (action === 'probe' || action === 'video') {
    if (form) return { status: action === 'probe' ? 'form' : 'occupied' };
    if (files.length || rows.length || titles.length || descriptions.length || tagBoxes.length || panels.length) return { status: 'occupied' };
    const controls = all(videoSelector);
    if (!controls.length) return waiting;
    const target = controls[0];
    if (controls.length !== 1 || target.webkitdirectory || !enabled(target) || !visible(target.closest('.upload-wrp'))) return blocked;
    const types = accept(target);
    if (!types.some(t => t === '.mp4' || t === 'video/mp4') ||
        types.some(t => !/^(\.[a-z0-9]+|video\/[\w.*+-]+)$/.test(t) || /^\.(?:jpe?g|png|gif|webp|txt|srt)$/.test(t))) return blocked;
    if (action === 'probe') return { status: 'ready' };
    if (!unobstructed(target.closest('.upload-wrp'))) return blocked;
    const extension = filename.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase();
    if (!extension || /[\\/]/.test(filename) ||
        !(types.includes(extension) || types.includes('video/*') || (extension === '.mp4' && types.includes('video/mp4')))) return blocked;
    return { status: 'file', selector: videoSelector };
  }

  const names = rows.flatMap(row => shown('.file-name, .file-item-content-text .title-text', row)).map(text).filter(Boolean);
  // Bilibili also puts a generic “upload complete” hint on the page, including at 0%.
  // Rounded counters such as 0.0MB/0.0MB tell us nothing about the upload outcome.
  const progress = rows.flatMap(row => shown('.progress-text', row)).map(text);
  const statuses = rows.flatMap(row => shown('.file-item-content-status-text, .file-status, .upload-status', row)).map(text);
  if (!filename || !stem || /[\\/]/.test(filename) || files.length > 1 || files.some(file => file.name !== filename) ||
      rows.length > 1 || names.some(name => ![filename, stem].includes(name)) ||
      [...progress, ...statuses].some(label => /上传失败|已取消|上传出错/.test(label))) return blocked;
  if (!form) return waiting;
  // Frameworks may clear a file input after taking it. A matching visible row is then required.
  if (!files.length && !names.length) return blocked;
  if (receipt && files.length && files[0] !== receipt.video) return blocked;
  const previews = () => shown('.cover-main .cover-img').map(el => getComputedStyle(el).backgroundImage)
    .filter(image => image.includes('url('));

  if (action === 'cover') {
    if (!input.cover) return blocked;
    const [panel] = panels;
    if (!panel) {
      if (input.coverSent) return blocked;
      if (input.coverOpened) return waiting;
      const entries = shown('.cover-main .edit-text, .cover-main .add-text, .cover-slot .cover-empty .add-text');
      if (!entries.length) return waiting;
      const entry = entries[0];
      if (entries.length !== 1 || !entry.matches('span, div') || !enabled(entry) ||
          entry.closest('a, button, form, .submit-add') || !/^(添加|更换|编辑|修改|设置)封面$/.test(text(entry)) || !unobstructed(entry)) return blocked;
      if (receipt) receipt.previousCovers = new Set(previews());
      entry.click();
      return { status: 'opened' };
    }
    if (input.coverOpened === false) return blocked;
    // The dual-aspect editor has two empty-slot inputs and one shared JPEG picker.
    // Choosing an empty slot only sets that ratio. Never pick an input by its position.
    const shared = shown(sharedPicker, panel);
    if (shared.length > 1) return blocked;
    const dual = shared.length === 1;
    const selector = panelSelector + (dual ? ' ' + sharedPicker : '') + ' input[type="file"]';
    const controls = all(selector);
    const slots = shown('.cover-editor-panel-canvas > div.active:not(.inactive) :is(#editor_4_3, #editor_16_9)', panel);
    if (!controls.length || !dual && !slots.length) return waiting;
    const target = controls[0];
    if (controls.length !== 1 || target.webkitdirectory || !panel.contains(target) ||
        !accept(target).every(t => /^(?:image\/(?:\*|jpeg|png|webp|gif|bmp)|\.(?:jpe?g|png|webp|gif|bmp))$/.test(t)) ||
        !accept(target).some(t => /^(?:image\/(?:\*|jpeg)|\.jpe?g)$/.test(t))) return blocked;
    if (dual) {
      const ratios = ['4_3', '16_9'];
      const slotRoot = '.cover-editor-panel-canvas > div ';
      if (!shared[0].contains(target)) return blocked;
      if (!input.coverSent) {
        if (!text(shared[0]).includes('上传封面') || !unobstructed(shared[0])) return blocked;
        const others = all('input[type="file"]', panel).filter(node => node !== target);
        if (others.some(node => !node.closest('.cover-editor-panel-canvas-empty .empty-uploader') || node.files.length)) return blocked;
        if (!ratios.every(ratio => shown(slotRoot + ':is(.cover-editor-panel-canvas-empty.ratio_' + ratio + ', #editor_' + ratio + ')', panel).length === 1)) return waiting;
      } else if (!ratios.every(ratio => {
        const canvas = shown(slotRoot + '#editor_' + ratio + ' canvas.lower-canvas', panel);
        return canvas.length === 1 && canvas[0].width > 0 && canvas[0].height > 0;
      })) return waiting;
    } else if (slots.length !== 1) return blocked;
    if (!input.coverSent) {
      if (target.files.length || !enabled(target)) return blocked;
      return { status: 'file', selector };
    }
    if (receipt && (!receipt.cover || target.files[0] !== receipt.cover)) return blocked;
    // Only the cover editor's own completion control. Never accept a generic OK, button or submit.
    const done = shown('div.button.submit', panel);
    if (done.length > 1) return blocked;
    const button = done[0];
    if (!button || !enabled(button) || target.files.length !== 1 || target.files[0].type !== 'image/jpeg' ||
        shown('.loading, [aria-busy="true"], .uploading', panel).length) return waiting;
    if (dual && !button.closest('.cover-editor-button')) return blocked;
    if (text(button) !== '完成' || button.closest('a, button, form, .submit-add, .submit-container') || button.querySelector('a, button, input') ||
        !unobstructed(button)) return blocked;
    button.click();
    return { status: 'confirmed' };
  }

  if (action !== 'fields' && action !== 'verify') return blocked;
  if (action === 'fields' && panels.length) return blocked;
  if (action === 'fields' && input.waitForControls &&
      ((body && !descriptions.length) || (tags.length && !tagBoxes.length))) return { status: 'mounting' };
  let write = false;
  const change = (node, value) => {
    if (!write || !enabled(node) || !visible(node) || document.activeElement === node) return;
    const prior = node.value ?? node.innerHTML;
    const before = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: value });
    if (!node.dispatchEvent(before) || !enabled(node) || !visible(node) || document.activeElement === node ||
        (node.value ?? node.innerHTML) !== prior) return;
    if (node.matches('input, textarea')) {
      if (node.maxLength >= 0 && value.length > node.maxLength) return;
      const proto = node.matches('textarea') ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, value);
    } else {
      // Quill mirrors paragraphs in its editor. Never parse supplied text as markup.
      const lines = value.split('\n').map(line => {
        const p = document.createElement('p');
        p.append(line || document.createElement('br'));
        return p;
      });
      node.replaceChildren(...lines);
    }
    node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  };

  function titleState() {
    if (!title) return 'skip';
    const node = titles[0];
    if (![title, '', filename, stem].includes(node.value)) return 'conflict';
    if (node.value !== title) change(node, title);
    if (node.value !== title) return 'missing';
    // Vue can restore its default filename. Recheck the counter in a later, read-only verify pass.
    const box = node.closest('.video-title-content') ?? node.closest('.title-container') ?? node.parentElement;
    const tips = shown('p.input-max-tip', box);
    const counts = tips.length ? tips : shown('span, div, small', box)
      .filter(el => !el.children.length && /^\d+\s*\/\s*80$/.test(text(el)));
    return counts.length === 1 && /^\d+\s*\/\s*80$/.test(text(counts[0])) &&
      parseInt(text(counts[0]), 10) === title.length ? 'matched' : 'pending';
  }
  function bodyState() {
    if (!body) return 'skip';
    const node = descriptions[0];
    if (!node) return 'missing';
    const plain = node.matches('textarea');
    const read = () => plain ? node.value : Array.from(node.childNodes, part => part.textContent).join('\n');
    if (read() === body) return 'matched';
    if (read() || (!plain && node.querySelector(':not(p, br)'))) return 'conflict';
    change(node, body);
    return read() === body ? 'matched' : 'missing';
  }
  function tagState() {
    if (!tags.length) return 'skip';
    const node = tagBoxes[0];
    if (!node) return 'missing';
    const box = node.closest('.tag-container');
    const selection = () => {
      // Only removable selections count. Recommendations, a paste event and an unconfirmed
      // tag input are not evidence that these tags survived the platform's automatic suggestions.
      const chips = box.querySelector('.tag-pre-wrp')
        ? shown('.tag-pre-wrp > div > p.label-item-v2-content', box)
          .filter(el => el.nextElementSibling?.matches('svg.close') || el.previousElementSibling?.matches('svg.close'))
        : shown('.tag-item:not(.hot-tag-item)', box);
      const active = new Set(chips.map(el => text(el).replace(/^[#＃]/, '')));
      const missing = tags.filter(tag => !active.has(tag));
      return { missing, exact: !missing.length && active.size === tags.length && !node.value };
    };
    const { missing, exact } = selection();
    if (!missing.length) return exact ? 'matched' : 'pending';
    if (node.value) return missing.includes(node.value) ? 'pending' : 'conflict';
    if (!write || !enabled(node) || document.activeElement === node) return 'pending';
    // Some versions support a paste of several tags. Otherwise stage just one for manual confirmation.
    // DataTransfer is local to this event and never reads or changes the system clipboard.
    const data = new DataTransfer();
    data.setData('text/plain', missing.join(','));
    const unhandled = node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    const after = selection();
    if (after.exact) return 'matched';
    if (unhandled && after.missing.length && !node.value) change(node, after.missing[0]);
    return 'pending';
  }
  const isUploadComplete = label => /^上传(?:完成|成功)$/.test(label);
  const complete = progress.length <= 1 && progress.every(label => isUploadComplete(label) || /^100(?:\.0+)?\s*[%％]$/.test(label)) &&
    (progress.some(isUploadComplete) || statuses.some(isUploadComplete));
  const images = previews();
  const preview = images.some(image => !receipt?.previousCovers?.has(image));
  const inspect = () => ({
    status: 'form', title: titleState(), body: bodyState(), tags: tagState(),
    video: complete ? 'matched' : 'pending',
    cover: !input.cover ? 'skip' : panels.length ? 'pending' : preview && input.coverSent ? 'matched' :
      input.coverSent && shown('.cover-main .cover-img').length ? 'pending' : 'missing',
  });
  const current = inspect();
  // Don't fill other parts of a form which already contains somebody's edits.
  if (action === 'verify' || Object.values(current).includes('conflict')) return current;
  write = true;
  return inspect();
}

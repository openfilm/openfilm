// Serialized into the creator's isolated top frame. The only actions here are
// returning one file input, and inserting plain text into empty fields. No
// form submissions, button clicks, keyboard events or automatic next steps.
export function uploadPage(site, _postIdOf, action, input, receipt) {
  const blocked = { status: 'blocked' }, waiting = { status: 'waiting' };
  const { filename, title, body, requested } = input;
  if (window !== window.top || !filename || /[\\/]/.test(filename)) return blocked;
  const all = (selector, root = document) => selector ? [...root.querySelectorAll(selector)] : [];
  const enabled = el => el.isConnected && !el.matches(':disabled,[readonly]') &&
    !el.closest('[inert],[aria-disabled=true],a[href],button,[type=submit],[role=link],nav,aside,[role=comment]');
  const visible = el => el?.isConnected && !el.closest('[inert],[hidden],[aria-hidden=true],nav,aside') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) &&
    el.getBoundingClientRect().width && el.getBoundingClientRect().height;
  const shown = (selector, root) => all(selector, root).filter(visible);
  const exposed = el => {
    if (!visible(el) || !enabled(el)) return false;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  };
  if (shown('[id*=captcha i],iframe[src*=captcha i],input[autocomplete=one-time-code],input[placeholder*=验证码]').length)
    return { status: 'verification' };
  if (shown('input[type=password], [role=alertdialog]').length) return blocked;
  if (site.gate && all(site.gate).some(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return blocked;
  const dialogs = shown('[role=dialog],[aria-modal=true],dialog[open]');
  const usable = root => visible(root) && enabled(root) &&
    dialogs.every(el => el === root || el.contains(root) || root.contains(el));
  const clean = value => value.replace(/\r\n?/g, '\n').replace(/^[\u200b\ufeff]+|[\u200b\ufeff]+$/g, '').trim();
  const text = el => clean(el.isContentEditable ? el.innerText : el.value);
  const busy = el => !!text(el) || !!el.querySelector('img,video,[contenteditable=false]');
  const editable = el => enabled(el) && (el.isContentEditable || el.matches('textarea,input[type=text],input:not([type])'));
  const labels = root => [root.getAttribute('aria-label'), ...shown('h1,h2,[role=heading]', root).map(el => el.innerText)]
    .filter(Boolean).map(s => s.trim());
  const videoNodes = all(site.video);
  const statusNodes = root => shown('[role=status],[role=alert],.upload-status,.upload-progress,[data-e2e=upload_status],ytcp-video-upload-progress', root);
  const finished = el => /^(?:上传成功|上传完成|已上传|upload complete|uploaded|upload finished|100% uploaded)[.!。]?$/im.test(el.innerText.trim());
  const safeFile = el => enabled(el) && !el.webkitdirectory && !el.files.length && !el.hasAttribute('onchange') &&
    (!el.form || new URL(el.form.action || location.href).origin === location.origin);
  const accept = el => el.accept.toLowerCase().split(',').map(part => part.trim());
  const image = /^(?:image\/(?:\*|jpeg|png|gif|webp|heic)|\.(?:jpe?g|png|webp|gif|heic))$/;
  const video = /^(?:video\/(?:\*|mp4|webm|quicktime|x-m4v|x-msvideo|x-matroska)|\.(?:mp4|mov|webm|m4v|avi|mkv))$/;
  if (action === 'probe' || action === 'video') {
    if (!videoNodes.length) return waiting;
    if (videoNodes.length !== 1) return blocked;
    const file = videoNodes[0], root = file.closest(site.form);
    if (!root || !usable(root) || !safeFile(file)) return blocked;
    if (site.newPost && !labels(root).some(label => new RegExp('^(?:' + site.newPost + ')$', 'i').test(label))) return blocked;
    const mime = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v', avi: 'video/x-msvideo', mkv: 'video/x-matroska' };
    const ext = filename.split('.').at(-1).toLowerCase();
    const types = accept(file);
    if (!Object.hasOwn(mime, ext) || !types.some(t => [mime[ext], '.' + ext, 'video/*'].includes(t)) ||
        !types.every(t => video.test(t) || (site.mixed && image.test(t)))) return blocked;
    const titleFields = shown(site.title, root), editors = shown(site.body, root);
    if (titleFields.length > 1 || editors.length > 1) return blocked;
    if (all('input[type=file]', root).some(el => el.files.length) ||
        shown('video,[role=progressbar],[data-testid=attachments] img,img[src^="blob:"]', root).length ||
        statusNodes(root).some(finished) ||
        shown('textarea,input[type=text],input:not([type]),[contenteditable=true]', root).some(el => busy(el)) ||
        [...titleFields, ...editors].some(el => !editable(el))) return { status: 'occupied' };
    if (action === 'probe') return { status: 'ready' };
    if ((receipt.file && (receipt.file !== file || receipt.root !== root)) || !exposed(root)) return blocked;
    receipt.file = file;
    receipt.root = root;
    return { status: 'file', selector: site.video };
  }
  if (!receipt?.video || receipt.video.name !== filename || receipt.file.files[0] !== receipt.video ||
      videoNodes.some(el => el !== receipt.file && el.files.length)) return blocked;
  // Never follow a replacement composer based on filename alone.
  const root = receipt.root;
  if (!usable(root) || (receipt.file.isConnected && !root.contains(receipt.file))) return blocked;
  const states = statusNodes(root);
  if (states.some(el => /上传失败|上传出错|upload failed|couldn.t upload|upload error/i.test(el.innerText))) return blocked;
  const ready = states.some(finished) &&
    !shown('[role=progressbar]:not([aria-valuenow="100"])', root).length;
  const headings = shown(site.title, root), editors = shown(site.body, root);
  if (headings.length > 1 || editors.length > 1) return blocked;
  const heading = headings[0], editor = editors[0];
  if (receipt.editing && (receipt.heading !== heading || receipt.editor !== editor)) return blocked;
  const titleState = () => {
    if (!requested.title) return 'skip';
    if (!title) return bodyState();
    if (!heading || !text(heading)) return 'missing';
    return text(heading) === title ? 'matched' : 'conflict';
  };
  function bodyState() {
    if (!editor || !text(editor)) return 'missing';
    return text(editor) === body ? 'matched' : 'conflict';
  }
  const preview = root => shown('img', root).filter(el => el.complete && el.naturalWidth && el.currentSrc).map(el => el.currentSrc);
  const confirmed = () => input.coverSent && receipt.cover && receipt.cover.type === 'image/jpeg' &&
    receipt.coverInput.files[0] === receipt.cover && receipt.tile.isConnected && root.contains(receipt.tile) &&
    preview(receipt.tile).some(src => !receipt.previous.has(src));
  const read = () => ({
    status: 'form', video: ready ? 'matched' : 'pending', title: titleState(),
    body: requested.body && body ? bodyState() : 'skip',
    tags: !requested.tags ? 'skip' : bodyState() === 'matched' && input.tags && input.tags.split(' ').every(tag =>
      shown('a[href*="/hashtag/"],a[href*="/tags/"],[data-hashtag]', editor).some(el => el.innerText.trim() === tag))
      ? 'matched' : 'pending',
    cover: !input.cover ? 'skip' : confirmed() ? 'matched' : input.coverSent ? 'pending' : 'missing',
  });
  if (action === 'verify') return receipt.editing ? read() : blocked;
  if (action === 'fields') {
    if (receipt.editing) return blocked;
    if (!heading && !editor) return waiting;
    if (input.waitForControls && ((title && !heading) || (body && !editor))) return { status: 'mounting' };
    // Do not overwrite user input, a pre-existing draft or even a suggested
    // title unless the site set it to this upload's exact filename.
    const auto = heading && [filename, filename.replace(/\.[^.]+$/, '')].includes(text(heading));
    if ((editor && busy(editor)) || (heading && busy(heading) && !auto)) return blocked;
    const fields = [[heading, title], [editor, body]].filter(([el, value]) => el && value);
    if (fields.some(([el, value]) => !editable(el) || !exposed(el) ||
        (el.maxLength >= 0 && value.length > el.maxLength) || (el instanceof HTMLInputElement && /\n/.test(value)))) return blocked;
    receipt.editing = true;
    receipt.heading = heading;
    receipt.editor = editor;
    for (const [el, value] of fields) {
      if (!root.contains(el) || !editable(el) || !exposed(el) || (busy(el) && !(el === heading && auto))) return blocked;
      if (el.isContentEditable) {
        el.focus({ preventScroll: true });
        if (document.activeElement !== el || !root.contains(el)) return blocked;
        const range = document.createRange();
        range.selectNodeContents(el);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
        // Chrome serializes an empty editable paragraph as two newlines.
        // Use explicit line breaks, never key events, to preserve blank lines.
        const lines = value.split('\n');
        if (lines.length > 512) return blocked;
        const editing = () => document.activeElement === el && root.contains(el) && el.contains(document.getSelection().anchorNode);
        for (const [i, line] of lines.entries()) {
          if (i && (!editing() || !document.execCommand('insertLineBreak'))) return blocked;
          if (line && (!editing() || !document.execCommand('insertText', false, line))) return blocked;
        }
        if (document.activeElement === el) el.blur();
      } else {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    return read();
  }
  if (action !== 'cover' || !input.cover || !site.cover || !receipt.editing) return blocked;
  if (Object.values(read()).some(value => value === 'conflict')) return blocked;
  // No multi-step crop dialogs. Attach only to an unambiguous, labelled
  // image-only control in this very editor, and verify an actual new preview.
  const tiles = shown(site.cover, root);
  if (tiles.length !== 1 || !exposed(tiles[0])) return blocked;
  const tile = tiles[0];
  if (input.coverSent) return confirmed() ? { status: 'confirmed' } : waiting;
  if (!/封面|缩略图|thumbnail|cover (?:photo|image)|upload cover/i.test([tile.innerText, ...labels(tile)].join(' '))) return blocked;
  const selector = ':is(' + site.cover + ') input[type=file]';
  const files = all(selector);
  if (files.length !== 1 || !tile.contains(files[0]) || !safeFile(files[0]) || files[0].multiple) return blocked;
  const types = accept(files[0]);
  if (!types.every(t => image.test(t)) || !types.some(t => /^(image\/(jpeg|\*)|\.jpe?g)$/.test(t))) return blocked;
  if (receipt.coverInput && (receipt.coverInput !== files[0] || receipt.tile !== tile)) return blocked;
  receipt.tile = tile;
  receipt.coverInput = files[0];
  receipt.previous = new Set(preview(tile));
  return { status: 'file', selector };
}

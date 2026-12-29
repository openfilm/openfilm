import { channelGates } from './creator-profile-cn.mjs';

// First-party full-window destinations. Being able to sign in is distinct from
// being on a page that accepts a file or can provide a verified work ID.
export const networks = new Map([
  ['weixin', { name: '视频号', hosts: ['channels.weixin.qq.com'], frames: ['open.weixin.qq.com', 'captcha.qq.com'] }],
  ['kuaishou', { name: '快手', hosts: ['cp.kuaishou.com', 'passport.kuaishou.com'] }],
  ['youtube', { name: 'YouTube', hosts: ['studio.youtube.com'] }],
  ['tiktok', { name: 'TikTok', hosts: ['www.tiktok.com'] }],
  ['instagram', { name: 'Instagram', hosts: ['www.instagram.com'] }],
  ['facebook', { name: 'Facebook', hosts: ['business.facebook.com', 'www.facebook.com'] }],
  ['threads', { name: 'Threads', hosts: ['www.threads.com', 'www.instagram.com'] }],
  ['x', { name: 'X', hosts: ['x.com'] }],
  ['linkedin', { name: 'LinkedIn', hosts: ['www.linkedin.com'] }],
  ['pinterest', { name: 'Pinterest', hosts: ['www.pinterest.com', 'analytics.pinterest.com'] }],
]);

// Anchors for the compose dialog, file controls and the creator's own posts.
// A generic file input, text box, or feed article alone never qualifies.
// The upload and report readers further require exact routes, visibility and
// matching labels. If a site changes its editor, the user can finish by hand.
export const controls = {
  weixin: {
    gate: channelGates.login + ', ' + channelGates.choose,
    form: '.post-create, .post-edit-wrap, .finder-post-create, .post-container:has(.finder-uploader)',
    video: '.finder-uploader input[type=file], .video-uploader input[type=file], .upload-video input[type=file]',
    title: 'input[placeholder*="短标题"], input[placeholder*="视频标题"]',
    body: '.input-editor[contenteditable=true], [contenteditable=true][data-placeholder*="描述"], textarea[placeholder*="视频描述"]',
    cover: '.cover-uploader, .video-cover, .cover-upload',
    rows: '.post-list .post-item, .post-list .post-card, .post-list .weui-desktop-table__tr, .finder-post-list tbody tr',
    heading: '.post-title, .post-desc, .video-desc, .finder-title',
  },
  kuaishou: {
    form: '.publish-video, .video-publish, .video-upload, .upload-content:has(.upload-area), .upload-container:has(.upload-video)',
    video: '.upload-area input[type=file], .upload-video input[type=file], .upload-btn input[type=file], .video-upload input[type=file][accept*="video" i]',
    body: '.editor[contenteditable=true], .ql-editor[contenteditable=true], [contenteditable=true][data-placeholder*="描述"], textarea[placeholder*="描述"]',
    cover: '.cover-upload, .video-cover, .cover-uploader',
    rows: '.work-list .work-item, .video-list .video-item, .photo-list .photo-item, .work-list tbody tr, .video-list tbody tr',
    heading: '.work-title, .video-title, .photo-caption, .video-desc',
  },
  youtube: {
    form: 'ytcp-uploads-dialog, ytcp-video-upload-dialog',
    video: 'ytcp-uploads-file-picker input[type=file][accept*="video" i], input[type=file][name=Filedata], ytcp-uploads-dialog input[type=file][accept*="video" i]',
    title: '#title-textarea #textbox[contenteditable=true]',
    body: '#description-textarea #textbox[contenteditable=true]',
    cover: 'ytcp-video-thumbnail-editor, ytcp-thumbnails-compact-editor, ytcp-thumbnail-uploader',
    rows: 'ytcp-video-section ytcp-video-row, ytcp-video-list ytcp-video-row',
    heading: '#video-title, a#video-title-link',
  },
  tiktok: {
    form: '[data-e2e="upload_container"], .upload-card, .upload-container:has(.upload-card), .upload-content:has([data-e2e="upload_video_button"])',
    video: '.upload-card input[type=file][accept*="video" i], [data-e2e=upload_container] input[type=file][accept*="video" i], .upload-content input[type=file][accept*="video" i]',
    body: '[data-e2e="caption_container"] [contenteditable=true], .caption-editor [contenteditable=true], .public-DraftEditor-content[contenteditable=true]',
    cover: '[data-e2e="cover_container"], .cover-container, .cover-upload',
    rows: '[data-e2e="content_item"], [data-e2e="video_item"], .post-list .post-item, .video-list .video-item, [data-e2e="content_table"] [role=row]',
    heading: '[data-e2e="video_caption"], [data-e2e="video_title"], .video-title, .post-caption',
  },
  instagram: {
    form: '[role=dialog]:has(h1, h2, [role=heading])',
    video: 'input[type=file][accept*="video" i]',
    body: '[contenteditable=true][aria-label*="caption" i], [contenteditable=true][aria-label*="说明"], textarea[aria-label*="caption" i]',
    cover: '[aria-label="Cover photo" i], [aria-label="封面"], [aria-label="Edit cover" i]',
    rows: 'main article, main [role=row], [role=main] [role=row]',
    heading: 'h2, [role=heading], [data-testid="caption"]',
    mixed: true,
  },
  facebook: {
    form: '[role=dialog]:has([role=heading]), [role=main]:has([aria-label*="reel" i]), [role=main]:has([aria-label*="短片"])',
    video: 'input[type=file][accept*="video" i]',
    body: '[role=textbox][contenteditable=true][data-lexical-editor=true], textarea[aria-label*="description" i]',
    cover: '[aria-label="Thumbnail" i], [aria-label="缩略图"], [aria-label="Cover photo" i]',
    rows: '[role=main] [role=row], [role=main] [role=article], main tbody tr',
    heading: '[role=heading], [data-testid=post_message], [dir=auto][data-ad-preview=message]',
    mixed: true,
  },
  threads: {
    form: '[role=dialog]:has([contenteditable=true][role=textbox])',
    video: 'input[type=file][accept*="video" i]',
    body: '[contenteditable=true][role=textbox]',
    rows: 'main article, main [role=row], [role=main] [role=article], [role=main] [role=row]',
    heading: '[data-testid=post_text], [role=heading], [dir=auto][data-pressable-container]',
    mixed: true,
  },
  x: {
    form: '[role=dialog]:has([data-testid="tweetTextarea_0"]), [data-testid=tweetComposer], [data-testid=primaryColumn]:has([data-testid="tweetTextarea_0"]):not(:has([data-testid=tweet]))',
    video: 'input[type=file][data-testid=fileInput]',
    body: '[data-testid="tweetTextarea_0"][contenteditable=true], [data-testid="tweetTextarea_0"] [contenteditable=true]',
    rows: '[data-testid=primaryColumn] article[data-testid=tweet], [data-testid=analytics] [role=row], [data-testid=analytics] article',
    heading: '[data-testid=tweetText]',
    mixed: true,
  },
  linkedin: {
    form: '.share-box, .share-creation-state, .share-creation-state__content, .share-box-media-upload, .share-box-v2',
    video: 'input[type=file][accept*="video" i]',
    body: '.ql-editor[contenteditable=true], [role=textbox][data-placeholder][contenteditable=true]',
    cover: '.video-thumbnail, .share-box-video-thumbnail, [aria-label="Thumbnail" i]',
    rows: '.creator-analytics-post, .analytics-post-list .feed-shared-update-v2, .creator-analytics [role=row], main .feed-shared-update-v2',
    heading: '.update-components-text, .feed-shared-update-v2__description, .creator-analytics-post__title',
    mixed: true,
  },
  pinterest: {
    form: '[data-test-id="pin-builder"], [data-test-id="pin-creation-tool"], [data-test-id="pin-draft"], [data-test-id="pin-builder-form"]',
    video: 'input[type=file][accept*="video" i], input[type=file][data-test-id="storyboard-upload-input"]',
    title: 'input[placeholder*="title" i], textarea[placeholder*="title" i], input[placeholder*="标题"]',
    body: '[data-test-id="pin-draft-description"] [contenteditable=true], [data-test-id="description-container"] [contenteditable=true], textarea[placeholder*="description" i]',
    cover: '[data-test-id="video-cover"], [data-test-id="video-thumbnail"]',
    rows: '[data-test-id="top-pins"] [role=row], [data-test-id="pin-analytics-row"], [data-test-id="top-pins"] tbody tr',
    heading: '[data-test-id="pin-title"], [role=heading]',
    mixed: true,
  },
};

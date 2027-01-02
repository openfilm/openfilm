import wide from './art/screening-wide-27.webp';
import tall from './art/screening-tall-27.webp';
import { stage, stageStyle } from './screening-stage';

// No scripts, passwords, active links, or capabilities in the preview.
export function theater() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${stageStyle}a[aria-disabled]{cursor:default;pointer-events:none}
/* Chromium can force its own controls inside a script-free iframe. */
.watching #film::-webkit-media-controls{display:none!important}</style>
</head><body>${stage({ wide, tall })}</body></html>`;
}

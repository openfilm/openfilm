// @ts-check
import { join } from 'node:path';
import { nlePathUrl, xmlEscape } from './nle.mjs';

export const RELOCATE_XML = 'Relink XML after moving.command';

/** xmeml pathurl must be an absolute local file URL. This macOS helper rewrites only URLs under the
 * original package's media directory and publishes a separate XML at its new location.
 * @param {string} title @param {string} folder
 */
export function xmemlRelocationCommand(title, folder) {
  const prefix = xmlEscape(nlePathUrl(join(folder, 'media')) + '/');
  return `#!/bin/sh
# Move the whole export folder, run this on the destination Mac, then import the XML path printed below.
set -eu
CDPATH= cd -P -- "$(dirname -- "$0")"
exec /usr/bin/osascript -l JavaScript - "$PWD" <<'OPENFILM_RELINK'
ObjC.import('Foundation')
function run(args) {
  const folder = args[0], original = ${JSON.stringify(title + '.xml')}, prefix = ${JSON.stringify(prefix)}
  const fm = $.NSFileManager.defaultManager
  const source = $.NSString.stringWithContentsOfFileEncodingError(folder + '/' + original, $.NSUTF8StringEncoding, null)
  if (!source || source.isNil()) throw Error('Cannot read ' + original)
  const entities = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>' }
  const xml = ObjC.unwrap(source).replace(/<pathurl>([^<]+)<\\/pathurl>/g, function(tag, url) {
    if (!url.startsWith(prefix)) return tag
    const name = decodeURIComponent(url.slice(prefix.length).replace(/&(amp|apos|quot|lt|gt);/g, (s,k) => entities[k]))
    if (!name || name === '.' || name === '..' || name.includes('/')) throw Error('Invalid packaged media path: ' + name)
    const path = folder + '/media/' + name
    const isDirectory = Ref()
    if (!fm.fileExistsAtPathIsDirectory(path, isDirectory) || isDirectory[0] || !fm.isReadableFileAtPath(path)) throw Error('Missing media: ' + path)
    const newUrl = ObjC.unwrap($.NSURL.fileURLWithPath(path).absoluteString).replace(/&/g, '&amp;')
    return '<pathurl>' + newUrl + '</pathurl>'
  })
  const data = $(xml).dataUsingEncoding($.NSUTF8StringEncoding)
  const temp = folder + '/.openfilm-relink-' + ObjC.unwrap($.NSUUID.UUID.UUIDString) + '.tmp'
  if (!data.writeToFileOptionsError(temp, $.NSDataWritingWithoutOverwriting, null)) throw Error('Cannot write the relinked XML in ' + folder)
  try {
    for (let i = 1; ; i++) {
      const name = 'Relinked timeline' + (i === 1 ? '' : ' (' + i + ')') + '.xml'
      if (name.toLowerCase() === original.toLowerCase()) continue
      const path = folder + '/' + name
      // A same-volume move publishes the finished file and refuses an occupied name.
      if (fm.moveItemAtPathToPathError(temp, path, null)) return 'Import: ' + path
      const attrs = fm.attributesOfItemAtPathError(path, null)
      if (!attrs || attrs.isNil()) throw Error('Cannot publish the relinked XML at ' + path)
      if (ObjC.unwrap(attrs.fileType) === ObjC.unwrap($.NSFileTypeRegular) && Number(attrs.fileSize) === Number(data.length)) {
        const existing = $.NSData.dataWithContentsOfFile(path)
        if (existing && !existing.isNil() && existing.isEqualToData(data)) return 'Import: ' + path
      }
    }
  } finally {
    fm.removeItemAtPathError(temp, null)
  }
}
OPENFILM_RELINK
`;
}

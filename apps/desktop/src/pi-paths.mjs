// Pi 1.1 resolves @, ~, file URLs, Windows shell paths and macOS filename variants itself.
// Its package entry does not re-export these helpers. Use the pinned tools' actual resolver.
export const { resolveToCwd: toolPath, resolveReadPathAsync } = await import(new URL('./core/tools/path-utils.js', import.meta.resolve('@earendil-works/pi-coding-agent')));

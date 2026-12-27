/**
 * Codex receives the media inside its own process. Its ACP events and its rollout can each contain
 * the same pictures, audio, opaque file references and page cursors. Only keep counts in OpenFilm.
 */
const VIEW = 'video_understanding.video_view';
const META = 'video_understanding.get_metadata';
const official = name => name === VIEW || name === META;
const titleOf = tool => `mcp.codex_apps.${tool}`;
export const isVideoCallName = name => name === titleOf(VIEW) || name === titleOf(META);

export function videoCounts(content) {
  let frames = 0, audioClips = 0;
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type === 'image' || part?.type === 'input_image') frames++;
    if (part?.type === 'audio' || part?.type === 'input_audio') audioClips++;
  }
  return { frames, audioClips };
}

/** A later ACP update can carry just the id and result. Never keep the original event in the map. */
export function videoUpdate(update, calls) {
  const { sessionUpdate, toolCallId, status, rawInput, rawOutput } = update;
  if (sessionUpdate !== 'tool_call' && sessionUpdate !== 'tool_call_update') return update;
  if (sessionUpdate === 'tool_call') calls.delete(toolCallId);
  if (rawInput?.server && rawInput.server !== 'codex_apps') return update;
  const tool = rawInput?.server === 'codex_apps' && official(rawInput.tool) ? rawInput.tool
    : calls.get(toolCallId) ?? [VIEW, META].find(t => update.title === titleOf(t));
  if (!tool) return update;
  if (status === 'completed' || status === 'failed' || status === 'cancelled') calls.delete(toolCallId);
  else if (toolCallId) calls.set(toolCallId, tool);
  const event = { sessionUpdate, toolCallId, status, title: titleOf(tool), kind: 'read', rawInput: { server: 'codex_apps', tool } };
  if (rawOutput) event.rawOutput = {
    ...videoCounts(rawOutput.result?.content),
    isError: !!rawOutput.error || !!rawOutput.result?.isError,
  };
  return event;
}

/** The same tool in the model history, either called directly or inside Codex's exec tool. */
export function videoCallName(item) {
  const name = item.name;
  if (isVideoCallName(name)) return name;
  const id = item.namespace ? `${item.namespace}_${name}` : name;
  const match = /^mcp__codex_apps__video_understanding_(video_view|get_metadata)$/.exec(id) ??
    ((name === 'exec' || name === 'functions.exec') && typeof item.input === 'string'
      ? /\btools(?:\.|\[['"])mcp__codex_apps__video_understanding_(video_view|get_metadata)\b/.exec(item.input) : null);
  return match ? titleOf(`video_understanding.${match[1]}`) : null;
}

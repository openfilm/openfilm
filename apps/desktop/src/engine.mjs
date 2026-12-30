import { engineFeatures, engineSwitches } from 'openfilm/engine';

/** Share the export raster settings. Chromium only keeps the last list for each switch.
 * @param {Pick<Electron.CommandLine, 'appendSwitch' | 'getSwitchValue'>} command
 * @param {NodeJS.Platform} [platform]
 */
export function configureEngine(command, platform = process.platform) {
  for (const [name, value] of engineSwitches(platform)) command.appendSwitch(name, value);
  const enabled = command.getSwitchValue('enable-features');
  const features = engineFeatures(platform);
  if (features.length) command.appendSwitch('enable-features', [enabled, ...features].filter(Boolean).join(','));
  if (platform !== 'win32') return;

  // When DXGI waits fall back to a timer, the nominal vsync interval can be shorter than
  // the ticks received by Viz. Counting ticks to throttle a video sink then drops frames
  // even with the next picture ready. Let the media clock pick the frame on each tick.
  // Keep DirectComposition, display vsync and hardware overlays. Respect explicit overrides.
  const disabled = command.getSwitchValue('disable-features');
  const throttle = 'OnBeginFrameThrottleVideo';
  if ([enabled, disabled].some(list => list.split(',').some(s => s.trim().split(/[<:]/, 1)[0] === throttle))) return;
  command.appendSwitch('disable-features', [disabled, throttle].filter(Boolean).join(','));
}

// @ts-check
import { appleCopyPolicy } from 'openfilm/kernel/encoders';
import { AsyncLocalStorage } from 'node:async_hooks';

// An event per decoder change, never a readback of a picture. CDP names the
// selected implementation, but does not expose the native VT session flag.
/** @typedef {{ vt: number, other: number, unavailable: number, software: string }} Audit */
/** @type {AsyncLocalStorage<Audit>} */
const scope = new AsyncLocalStorage();

/** @param {import('playwright-core').BrowserContext} context @param {import('playwright-core').Page} page */
export async function observeDecoders(context, page) {
  const audit = scope.getStore();
  if (!audit) return;
  try {
    const session = await context.newCDPSession(page);
    const seen = new Set();
    session.on('Media.playerPropertiesChanged', ({ playerId, properties }) => {
      for (const { name, value } of properties) {
        if (name !== 'kVideoDecoderName' || !value || seen.has(playerId + '/' + value)) continue;
        seen.add(playerId + '/' + value);
        if (value === 'VideoToolboxVideoDecoder') audit.vt++;
        else if (/^(FFmpegVideoDecoder|Dav1dVideoDecoder|VpxVideoDecoder|Libgav1VideoDecoder|OpenH264VideoDecoder)$/i.test(value)) audit.software = value;
        else audit.other++;
      }
    });
    await session.send('Media.enable');
  } catch { audit.unavailable++; }
}

/** @param {() => Promise<any>} run */
export async function auditedAppleRender(run) {
  const audit = { vt: 0, other: 0, unavailable: 0, software: '' };
  const policy = { refused: false };
  const result = await appleCopyPolicy.run(policy, () => scope.run(audit, run));
  if (policy.refused) throw new Error('Apple-only export stopped. A media copy required an unsupported decoder or encoder.');
  if (audit.software) throw new Error('Apple-only export stopped. Browser reported software video decoding (' + audit.software + ').');
  return { ...result, drawing: { ...result.drawing, browserVideoToolboxPlayers: audit.vt,
    browserOtherPlayers: audit.other, decoderObserversUnavailable: audit.unavailable } };
}

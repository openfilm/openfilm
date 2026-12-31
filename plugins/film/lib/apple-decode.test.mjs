import assert from 'node:assert/strict';
import test from 'node:test';
import { auditedAppleRender, observeDecoders } from './apple-decode.mjs';

async function player(value) {
  const context = {newCDPSession: async () => ({
    on(_, tell) { tell({ playerId: '1', properties: [{ name: 'kVideoDecoderName', value }] }); },
    async send() {},
  })};
  await observeDecoders(context, {});
  return {};
}

test('known software video decoding stops strict delivery, other runs remain isolated', async () => {
  await Promise.all([
    assert.rejects(auditedAppleRender(() => player('FFmpegVideoDecoder')), /software video/),
    player('FFmpegVideoDecoder'),
    auditedAppleRender(() => player('VideoToolboxVideoDecoder')).then(r => assert.equal(r.drawing.browserVideoToolboxPlayers, 1)),
    auditedAppleRender(() => player('MojoVideoDecoder')).then(r => assert.equal(r.drawing.browserOtherPlayers, 1)),
  ]);
});

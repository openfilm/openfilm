import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cutOnlyXml } from './xmeml-cut-view.mjs';
import { xmemlDocument } from './nle.mjs';

const rate = { fps: 30, timebase: 30, ntsc: false };
const file = { id: 'file-1', name: 'original', path: '/p/media/shot.mov', durationFrames: 60,
  nativeRate: rate, video: { w: 160, h: 90, alpha: false, still: false }, job: { kind: 'copy', from: '/p/shot.mov' } };
const marker = (frame) => ({ id: 'm' + frame, name: 'child' + frame, color: 'red', frame });
const nested = { id: 'a', name: 'nest', fileId: '', sequence: 'child', start: 1, end: 4, in: 2, out: 5, enabled: true };
const shot = { id: 's', name: 'shot', fileId: 'file-1', start: 0, end: 10, in: 8, out: 18, enabled: true };
function pair() {
  const track = (clip) => [{ name: '', enabled: true, clips: [structuredClone(clip)] }];
  const base = { rate, width: 160, height: 90, audio: [], files: [], sequenceMarkers: [] };
  return [{ ...base, key: 'main', name: 'main', durationFrames: 4, video: track(nested) },
    { ...base, key: 'child', name: 'child', durationFrames: 10, video: track(shot), files: [structuredClone(file)],
      sequenceMarkers: [marker(1), marker(2), marker(4), marker(5)] }];
}
test('clipped guide endpoints, two uses, nonzero source start and original handles', () => {
  const pairOfCuts = pair(), main = pairOfCuts[0];
  main.video[0].clips.push({ ...nested, id: 'b', start: 4, end: 7 }); main.durationFrames = 7;
  const original = xmemlDocument(pairOfCuts);
  const xml = cutOnlyXml(pairOfCuts);
  assert.match(xml, /<clipitem id="a-s">/); assert.match(xml, /<clipitem id="b-s">/);
  assert.equal(xml.match(/<in>10<\/in>/g).length, 2); assert.equal(xml.match(/<out>13<\/out>/g).length, 2);
  assert.equal(xml.match(/<file id="file-1">/g).length, 1); assert.match(xml, /<duration>60<\/duration>/);
  assert.deepEqual([...xml.matchAll(/<marker><name>([^<]+)<\/name><in>(\d+)/g)].map(x=>[x[1],+x[2]]),
    [['child2',1],['child4',3],['child2',4],['child4',6]]);
  assert.equal(xmemlDocument(pairOfCuts), original);
});
for (const [name, change] of [
  ['woven audio', ([,c])=>{c.audio=c.video;}], ['different clock', ([,c])=>{c.rate={fps:25};}],
  ['different stage', ([,c])=>{c.height=160;}], ['foreign source clock', ([,c])=>{c.files[0].nativeRate={fps:60};}],
  ['camera motion', ([m])=>{m.video[0].clips[0].motion={scale:80};}], ['source speed', ([,c])=>{c.video[0].clips[0].speed=2;}],
  ['extra picture layer', ([,c])=>{c.video.push(c.video[0]);}], ['hidden track', ([,c])=>{c.video[0].enabled=false;}],
  ['missing outside media', ([,c])=>{c.files=[];}], ['linked media', ([,c])=>{c.files[0].job.kind='link';}],
  ['different native dimensions', ([,c])=>{c.files[0].video.w=640;}], ['source with audio', ([,c])=>{c.files[0].audio={channels:2,sampleRate:48000};}],
  ['past physical end', ([,c])=>{c.files[0].durationFrames=12;}], ['inner gap', ([,c])=>{c.video[0].clips[0].start=3;c.video[0].clips[0].in+=3;}],
  ['overlap in child', ([,c])=>{c.video[0].clips.push({...c.video[0].clips[0],id:'overlap'});}],
  ['trailing gap', ([m])=>{m.durationFrames++;}], ['recursive child', ([,c])=>{c.video[0].clips[0].sequence='main';}],
  ['child range exceeds duration', ([,c])=>{c.durationFrames=3;}], ['no nest', ([m])=>{delete m.video[0].clips[0].sequence;}],
]) test('omit optional view for ' + name, () => { const p=pair(); change(p); assert.equal(cutOnlyXml(p),null); });

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simpleKdenliveMix, canWriteKdenliveMix, kdenliveMixXml } from './kdenlive-edit.mjs';
const plan = () => ({
  width: 160, height: 90, rate: { fps: 30 }, durationFrames: 15, name: '甲 & 乙',
  files: [
    { id:'v', name:'A&B.mov', path:'/export/media/A&B.mov', job:{kind:'copy'}, video:{w:160,h:90,alpha:false,still:false}, nativeRate:{fps:30}, durationFrames:60 },
    { id:'a', name:'测试.wav', path:'/export/media/测试.wav', job:{kind:'copy'}, audio:{channels:2,sampleRate:48000}, durationFrames:60 }
  ],
  video:[{name:'Video',enabled:true,clips:[
    {fileId:'v',name:'a',enabled:true,start:0,end:6,in:6,out:12},{fileId:'v',name:'b',enabled:true,start:9,end:15,in:30,out:36}
  ]}],
  audio:[{name:'Music',enabled:true,clips:[{fileId:'a',name:'wav',enabled:true,start:0,end:15,in:3,out:18,gain:0.5}]}],
});
test('keeps original source handles, internal gaps, sound level and both marker clocks', () => {
  const p=plan(); assert.equal(simpleKdenliveMix(p),true);
  const xml=kdenliveMixXml(p,[{id:'m',name:'X<&',color:'red',t:.3},{id:'s',name:'Y',color:'blue',clip:'a',t:.8}]);
  assert.match(xml,/<entry producer="src0" in="6" out="11"\/>\s*<blank length="3"\/>\s*<entry producer="src0" in="30" out="35"\/>/);
  assert.match(xml,/<entry producer="src1" in="3" out="17"/);
  assert.match(xml,/name="level">-6\.0205999/);
  assert.match(xml,/name="resource">media\/A&amp;B.mov</);
  assert.match(xml,/name="kdenlive:markers">[^<]*\b24\b/);
  assert.match(xml,/name="kdenlive:sequenceproperties.guides">[^<]*\b9\b/);
  assert.doesNotMatch(xml,/\/export|\/Users/);
});
test('offers the companion for a trimmed or level-adjusted WAV with untrimmed picture', () => {
  const withWav = (start, gain) => {
    const p = plan();
    for (const c of p.video[0].clips) {
      c.in = 0;
      c.out = c.end - c.start;
    }
    Object.assign(p.audio[0].clips[0], { in:start, out:start + p.durationFrames, gain });
    return p;
  };
  const p = withWav(3, 0.5);
  assert.equal(simpleKdenliveMix(p), true);
  assert.equal(simpleKdenliveMix(withWav(3, 1)), true);
  assert.equal(simpleKdenliveMix(withWav(0, 0.5)), true);
  assert.equal(simpleKdenliveMix(withWav(0, 1)), false);
  assert.equal(simpleKdenliveMix(withWav(0, undefined)), false);
  for (const gain of [0, -1, NaN, Infinity]) assert.equal(simpleKdenliveMix(withWav(3, gain)), false);
  const xml = kdenliveMixXml(p, []);
  assert.match(xml, /<entry producer="src1" in="3" out="17"/);
  assert.match(xml, /name="level">-6\.0205999/);
  assert.match(xml, /<entry producer="src0" in="0" out="5"\/>\s*<blank length="3"\/>/);
  p.audio[0].clips[0].volumeKeys = [{ when:2, value:0.3 }];
  assert.equal(simpleKdenliveMix(p), false);
});
test('leaves the canonical interchange as the only project for unsupported track semantics', () => {
  for(const mutation of [
    p=>p.video.push(p.video[0]),p=>p.audio[0].enabled=false,p=>p.audio[0].clips[0].volumeKeys=[{when:2,value:.4}],
    p=>p.audio[0].clips[0].gain=0,p=>p.video[0].clips[1].start=5,p=>p.video[0].clips[0].speed=.5,
    p=>p.video[0].clips[0].motion={scale:2},p=>p.video[0].clips[0].in=-1,p=>p.video[0].clips[0].out=600,
    p=>p.files[0].job={kind:'link'},p=>p.files[0].video.alpha=true,p=>p.files[0].audio=p.files[1].audio,
    p=>p.files[0].nativeRate.fps=30000/1001,p=>p.files[0].video.w=144,p=>p.files[0].durationFrames=1201,p=>p.files[1].audio.channels=6,
    p=>p.rate.fps=25,p=>p.audio[0].clips[0].linkGroup='linked',
  ]) {const p=plan();mutation(p);assert.equal(simpleKdenliveMix(p),false,mutation.toString());}
});
test('returns the caller’s cancellation before probing media', async () => {
  const c=new AbortController();c.abort(new Error('stopped'));
  await assert.rejects(canWriteKdenliveMix(plan(),()=>{throw Error('unreachable');},c.signal),/stopped/);
});

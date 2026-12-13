import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planNleTimeline } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';

const facts = { w: 640, h: 360, hasVideo: true, fps: 30, hasAudio: true, duration: 6, channels: 2, sampleRate: 48_000 };
function scene(fps, media, kind, fcpxmlRetime=true, duration=6, tailStart=5.888) {
  const source = { ...facts, duration };
  const shot = (id,track,at,from,to,speed=1) => ({
    id, track, at, from, end:at+(to-from)/speed, speed, facts:source, kind:'video', hidden:false,
    path:'/project/source.mov', src:'source.mov',
  });
  const items = [shot('overlay',0,1,0,.5),shot('last',1,0,tailStart,duration,.101),shot('after',1,1.109,0,.5)];
  const pictures = kind==='ordinary' ? [shot('full',0,0,0,duration)] : items;
  const sounds = pictures.map(p=>({
    id:p.id,picture:p.id,src:p.src,path:p.path,track:p.track,at:p.at,speed:p.speed,from:p.from,
    to:p.id==='last'||p.id==='full'?duration:.5,volume:1,enabled:true,role:'footage',facts:source,
    ...(kind==='fade'&&p.id==='last'?{fade:[0,.01]}:{}),
    ...(kind==='gain'&&p.id==='last'?{levels:[[0,1],[1,.5]]}:{}),
  }));
  return planNleTimeline({stage:{w:640,h:360},pictures,sounds,duration:Math.max(...pictures.map(p=>p.end))},
    { title:'Tail',fps,audio:'clips',audioTracks:'source',media,mediaDir:'/project/media',footage:'source',fcpxmlRetime });
}
const val = (node,k) => {
  const [n,d=1]=node.match(new RegExp('\\b'+k+'="([0-9/]+)s"'))[1].split('/');
  return Number(n)/Number(d);
};
for(const media of ['copy','link']) {
  test('FCPXML '+media+' keeps a paired slow EOF cut under another track',()=>{
    for(const [fps,frames] of [[23.976,27],[24,27],[25,28],[60,67]]) {
      const plan=scene(fps,media,'tail');
      assert.deepEqual(plan.video[0].clips.map(c=>[c.name,c.start,c.end]),[['last',0,frames],['after',frames,Math.round(1.609*plan.rate.fps)]]);
      assert.equal(plan.video[1].clips[0].name,'overlay');
      assert.equal(plan.video.length,2);
      const xml=fcpxmlDocument(plan);
      const audio=xml.match(/<audio [^>]*name="last"[^>]+>/)[0];
      const start=val(audio,'start'),end=start+val(audio,'duration');
      assert.ok(Math.abs(start-5.888)<1e-7);
      assert.ok(end<=6+Number.EPSILON*6 && end>6-1e-7);
    }
  });
  test('FCPXML '+media+' keeps unaffected constant-rate and gain automation XML',()=>{
    for(const fps of [23.976,24,25,29.97,30,50,59.94,60]) {
      assert.equal(fcpxmlDocument(scene(fps,media,'ordinary')),fcpxmlDocument(scene(fps,media,'ordinary',false)));
      for(const kind of ['fade','gain'])if([23.976,24,25,60].includes(fps))
        assert.equal(fcpxmlDocument(scene(fps,media,kind)),fcpxmlDocument(scene(fps,media,kind,false)));
    }
  });
}

for (const media of ['copy', 'link']) {
  test('FCPXML ' + media + ' keeps NTSC slow source clocks within a 32-bit timescale', () => {
    for (const fps of [23.976, 29.97, 59.94]) {
      const xml = fcpxmlDocument(scene(fps, media, 'tail'));
      for (const [, denominator] of xml.matchAll(/="-?\d+\/(\d+)s"/g)) assert.ok(Number(denominator) <= 0x7fffffff);
      const first = xml.match(/<clip [^>]*name="last"[^>]*>/)[0];
      const overlay = xml.match(/<clip [^>]*name="overlay"[^>]*>/)[0];
      assert.equal(val(first, 'start'), 5.888);
      assert.equal(val(overlay, 'offset'), 6.889);
    }
  });
  test('FCPXML ' + media + ' limits NTSC asset length to the measured file when regular cuts fit', () => {
    for (const fps of [23.976, 29.97, 59.94]) {
      const xml = fcpxmlDocument(scene(fps, media, 'tail'));
      assert.equal(val(xml.match(/<asset [^>]*>/)[0], 'duration'), 6);
      assert.equal(val(xml.match(/<timept [^>]*value="[^0][^"]*"[^>]*>/)[0], 'value'), 6);
    }
  });
  test('FCPXML ' + media + ' keeps the paired 23.976 audio cut sample-exact at EOF', () => {
    const xml = fcpxmlDocument(scene(23.976, media, 'tail'));
    const audio = xml.match(/<audio [^>]*name="last"[^>]*>/)[0];
    assert.equal(val(audio, 'start') * 48000, 282624);
    assert.equal(val(audio, 'duration') * 48000, 5376);
  });
}

test('FCPXML keeps an integral NTSC source end without rounding up a genuine partial tick', () => {
  for (const seconds of [6.1, 6.1 - 0.4e-9]) {
    const xml = fcpxmlDocument(scene(23.976, 'copy', 'tail', true, seconds, 5.988));
    const audio = xml.match(/<audio [^>]*name="last"[^>]*>/)[0];
    const duration = val(audio, 'duration');
    assert.equal(val(audio, 'start'), 5.988);
    assert.equal(duration, seconds === 6.1 ? 0.112 : 67199999 / 600000000);
  }
});

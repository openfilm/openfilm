import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryOf, networkOf } from './web-libraries.mjs';

test('a library on a CDN is named as people know it, with its version', () => {
  assert.deepEqual(libraryOf('https://cdn.jsdelivr.net/npm/three@0.184.0/build/three.module.js'), { host: 'cdn.jsdelivr.net', name: 'three.js', version: '0.184.0' });
  assert.deepEqual(libraryOf('https://cdn.jsdelivr.net/npm/three@0.184.0/examples/jsm/controls/OrbitControls.js'), { host: 'cdn.jsdelivr.net', name: 'three.js', version: '0.184.0' });
  assert.deepEqual(libraryOf('https://unpkg.com/@tensorflow/tfjs@4.22.0/dist/tf.min.js'), { host: 'unpkg.com', name: 'TensorFlow.js', version: '4.22.0' });
  assert.deepEqual(libraryOf('https://esm.sh/v135/gsap@3.12.5/es2022/gsap.mjs'), { host: 'esm.sh', name: 'GSAP', version: '3.12.5' });
  assert.deepEqual(libraryOf('https://ga.jspm.io/npm:d3@7.9.0/src/index.js'), { host: 'ga.jspm.io', name: 'D3', version: '7.9.0' });
  assert.deepEqual(libraryOf('https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.9.0/p5.min.js'), { host: 'cdnjs.cloudflare.com', name: 'p5.js', version: '1.9.0' });
  assert.deepEqual(libraryOf('https://cdn.jsdelivr.net/npm/some-lib/dist/x.js'), { host: 'cdn.jsdelivr.net', name: 'some-lib' });
  assert.deepEqual(libraryOf('https://cdn.jsdelivr.net/gh/user/repo@v2.0.1/a.js'), { host: 'cdn.jsdelivr.net', name: 'repo', version: '2.0.1' });
});

test('Google\'s fonts are Google Fonts, another site is its site, and what is no site is nothing', () => {
  assert.deepEqual(libraryOf('https://fonts.googleapis.com/css2?family=Inter'), { host: 'fonts.googleapis.com', name: 'Google Fonts' });
  assert.deepEqual(libraryOf('https://fonts.gstatic.com/s/inter/v1/a.woff2'), { host: 'fonts.googleapis.com', name: 'Google Fonts' });
  assert.deepEqual(libraryOf('https://example.com/data/plan.json'), { host: 'example.com' });
  assert.equal(libraryOf('data:image/png;base64,AAAA'), null);
  assert.equal(libraryOf('not an address'), null);
});

test('a film\'s addresses say each library once, and a site once unless a library of it is named', () => {
  const said = networkOf([
    'https://cdn.jsdelivr.net/npm/three@0.184.0/build/three.module.js',
    'https://cdn.jsdelivr.net/npm/three@0.184.0/examples/jsm/postprocessing/EffectComposer.js',
    'https://cdn.jsdelivr.net/npm/three@0.184.0/build/three.module.js.map',
    'https://fonts.googleapis.com/css2?family=Inter',
    'https://fonts.gstatic.com/s/inter/v1/a.woff2',
    'https://example.com/a.json',
    'https://example.com/b.json',
  ]);
  assert.deepEqual(said, [
    { host: 'example.com' },
    { host: 'fonts.googleapis.com', name: 'Google Fonts' },
    { host: 'cdn.jsdelivr.net', name: 'three.js', version: '0.184.0' },
  ]);
});

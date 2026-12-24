import assert from 'node:assert/strict';
import { test } from 'node:test';
import { douyinCover, xiaohongshuCover } from './douyin-cover.mjs';

// Only the JPEG frame header is read outside the native codec.
function frame(width, height) {
  const bytes = Buffer.from('ffd8ffc00011080000000003012200021101031101ffd9', 'hex');
  bytes.writeUInt16BE(height, 7);
  bytes.writeUInt16BE(width, 9);
  return bytes;
}

function fixture(width, height) {
  const bytes = frame(width, height);
  const output = frame(1440, 1080);
  const calls = [];
  const fill = Buffer.from([3, 2, 1, 255]);
  const encoded = {
    isEmpty: () => false,
    toJPEG(quality) { calls.push(['encode', quality]); return output; },
  };
  let canvas;
  const source = {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    resize(options) {
      calls.push(['resize', options]);
      return {
        ...encoded, getSize: () => options,
        toBitmap() {
          const pixels = Buffer.alloc(options.width * options.height * 4, fill);
          pixels[0] = 55;
          pixels[pixels.length - 4] = 99;
          return pixels;
        },
      };
    },
  };
  const nativeImage = {
    createFromBuffer(input) { assert.equal(input, bytes); return source; },
    createFromBitmap(pixels, size) {
      calls.push(['bitmap', size]);
      assert.equal(pixels.length, 1440 * 1080 * 4);
      canvas = pixels;
      return encoded;
    },
  };
  const pixel = (x, y) => canvas.readUInt32BE((y * 1440 + x) * 4);
  return { bytes, source, nativeImage, output, calls, pixel, encoded };
}

test('Douyin fits each whole frame in a centered landscape JPEG without modifying the original', () => {
  const border = 0x24230eff;
  for (const [width, height, x, y, w, h] of [
    [640, 360, 0, 135, 1440, 810],
    [360, 640, 416, 0, 608, 1080],
    [1600, 1600, 180, 0, 1080, 1080],
    [1000, 601, 0, 107, 1440, 865],
  ]) {
    const { bytes, nativeImage, output, calls, pixel } = fixture(width, height);
    const original = Buffer.from(bytes);
    assert.equal(douyinCover(bytes, nativeImage), output);
    assert.deepEqual(bytes, original);
    assert.deepEqual(calls, [
      ['resize', { width: w, height: h, quality: 'best' }],
      ['bitmap', { width: 1440, height: 1080 }],
      ['encode', 92],
    ]);
    assert.equal(pixel(0, 0), border);
    assert.equal(pixel(1439, 1079), border);
    assert.equal(pixel(x, y), 0x370201ff);
    assert.equal(pixel(x + w - 1, y + h - 1), 0x630201ff);
    assert.equal(pixel(720, 540), 0x030201ff);
    assert.equal(x ? pixel(x - 1, 540) : pixel(720, y - 1), border);
    assert.equal(x ? pixel(x + w, 540) : pixel(720, y + h), border);
  }
});

test('RedNote preserves the full width of a landscape cover without converting narrower images', () => {
  const wide = fixture(640, 360);
  const original = Buffer.from(wide.bytes);
  assert.equal(xiaohongshuCover(wide.bytes, wide.nativeImage), wide.output);
  assert.deepEqual(wide.bytes, original);
  assert.equal(wide.pixel(0, 134), 0x24230eff);
  assert.equal(wide.pixel(0, 135), 0x370201ff);
  assert.equal(wide.pixel(1439, 944), 0x630201ff);
  assert.equal(wide.pixel(1439, 945), 0x24230eff);
  for (const [w, h] of [[640, 480], [640, 640], [480, 640], [360, 640]]) {
    const item = fixture(w, h);
    assert.equal(xiaohongshuCover(item.bytes, item.nativeImage), item.bytes);
    assert.deepEqual(item.calls, []);
  }
});

test('4:3 source JPEGs retain their bytes when large enough and need no padding when upscaled', () => {
  for (const [w, h] of [[1440, 1080], [1600, 1200]]) {
    const { bytes, nativeImage, calls } = fixture(w, h);
    assert.equal(douyinCover(bytes, nativeImage), bytes);
    assert.deepEqual(calls, []);
  }
  const { bytes, nativeImage, calls, output } = fixture(640, 480);
  assert.equal(douyinCover(bytes, nativeImage), output);
  assert.deepEqual(calls, [['resize', { width: 1440, height: 1080, quality: 'best' }], ['encode', 92]]);
});

test('reject malformed or oversized JPEGs before decoding and bad dimensions before resizing', () => {
  const huge = Buffer.concat([frame(640, 360).subarray(0, -2), Buffer.alloc(330_000), Buffer.from('ffd9', 'hex')]);
  for (const bytes of [null, 'file.jpg', Buffer.alloc(12), frame(640, 360).subarray(0, -1), frame(1601, 100), huge]) {
    assert.throws(() => douyinCover(bytes, { createFromBuffer: () => assert.fail('decoded') }), /Invalid source cover/);
  }
  for (const width of [0, -1, NaN, Infinity, 1.5, 1601]) {
    const { bytes, source, nativeImage, calls } = fixture(320, 640);
    source.getSize = () => ({ width, height: 640 });
    assert.throws(() => douyinCover(bytes, nativeImage), /Invalid cover dimensions/);
    assert.deepEqual(calls, []);
  }
});

test('a failed decode, resize, bitmap read or JPEG encoding cannot produce an upload', () => {
  const { bytes, source, nativeImage, encoded } = fixture(640, 360);
  encoded.toJPEG = () => Buffer.alloc(0);
  assert.throws(() => douyinCover(bytes, nativeImage), /Cannot encode cover/);
  const resize = source.resize;
  source.resize = options => ({ ...resize(options), toBitmap: () => Buffer.alloc(10) });
  assert.throws(() => douyinCover(bytes, nativeImage), /Invalid cover bitmap/);
  source.resize = options => ({ ...resize(options), getSize: () => ({ width: 1441, height: 1080 }) });
  assert.throws(() => douyinCover(bytes, nativeImage), /Cannot resize cover/);
  source.isEmpty = () => true;
  assert.throws(() => douyinCover(bytes, nativeImage), /Cannot decode cover/);
});

/** Only this manifest and license notices ship. The host downloads each model on first use, from OpenFilm's own host or
    else from its publisher, `url` (vision-assets.mjs visionModelUrls). */
const sam = 'https://huggingface.co/diffusionstudio/sam2.1-tiny-video-onnx-fp16/resolve/66673b5db39371b7dd7847f4d3bc0d4f4179b79e/';
export const VISION_MODELS = Object.freeze({
  'lama.onnx': {
    bytes: 208044816, bundled: false, license: 'Apache-2.0',
    sha256: '1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6',
    url: 'https://huggingface.co/Carve/LaMa-ONNX/resolve/c3c0c9e468934d62e79c329e35d82dd09ff8c444/lama_fp32.onnx',
  },
  'person.tflite': {
    bytes: 250177,
    bundled: false,
    license: 'Apache-2.0',
    sha256: '490e9ea734313e0de10fa0cd9e3c6133e36ea4db2b7a49bde9ef019f72796b8e',
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite',
  },
  'face.task': {
    bytes: 3758596,
    bundled: false,
    license: 'Apache-2.0',
    sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  },
  'portrait.onnx': {
    bytes: 12984781,
    bundled: false,
    license: 'Apache-2.0',
    sha256: '25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6',
    url: 'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_fp16.onnx',
  },
  'subject.onnx': {
    bytes: 98484532,
    bundled: false,
    license: 'MIT',
    sha256: 'eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516',
    url: 'https://huggingface.co/studioludens/birefnet-lite-512/resolve/962e67969ec6acec9c19fab76acee4f5e22e990c/onnx/model_fp16.onnx',
  },
  'refine.onnx': {
    bytes: 103885865, bundled: false, license: 'Apache-2.0',
    sha256: 'bf28d2e0be2c073286e88d60ad649d7123da2749a2d99133fd1098d5887e0225',
    url: 'https://huggingface.co/Xenova/vitmatte-small-composition-1k/resolve/6bc1297f6140f055a227b6d2cfe8c093281f35d2/onnx/model.onnx',
  },
  'face-regions.tflite': {
    bytes: 16371837, bundled: false, license: 'Apache-2.0',
    sha256: 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0',
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite',
  },
  'sam2-constants.json': {
    bytes: 9781, bundled: false, license: 'Apache-2.0',
    sha256: '67583810f4b80b762285377a5cc1066bbe19cdf8ef7fc87ff6aa78fc79830ef2',
    url: sam + 'constants.json',
  },
  'sam2-mask-decoder.onnx': {
    bytes: 8898805, bundled: false, license: 'Apache-2.0',
    sha256: '6bc158b0d028777ca2e25203ece0f27429c436de39a5c7fe301b3858d6059789',
    url: sam + 'onnx/mask_decoder.onnx',
  },
  'sam2-memory-attention.onnx': {
    bytes: 13029470, bundled: false, license: 'Apache-2.0',
    sha256: '67c4e4da01bc7f501b88294bb19a8200362915ece04e9d7e367a437658f342c9',
    url: sam + 'onnx/memory_attention.onnx',
  },
  'sam2-memory-encoder.onnx': {
    bytes: 2807753, bundled: false, license: 'Apache-2.0',
    sha256: '8b2bb6810444cee684ef938b7464c5645653f236014f5497c3db3654818cc7ce',
    url: sam + 'onnx/memory_encoder.onnx',
  },
  'sam2-pointer-tpos.onnx': {
    bytes: 34228, bundled: false, license: 'Apache-2.0',
    sha256: '3ab5bfce40ed01208301b2d8f596b9c9f7f493dcd7e09ef01ec22e5be3694bd7',
    url: sam + 'onnx/pointer_tpos.onnx',
  },
  'sam2-vision-encoder.onnx': {
    bytes: 58385353, bundled: false, license: 'Apache-2.0',
    sha256: '24e9ccf5994be5c8dd93ebe771a4cc4f8bb122d0524555ac3ba4e7141710b133',
    url: sam + 'onnx/vision_encoder.onnx',
  },
});

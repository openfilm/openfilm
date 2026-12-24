// @ts-check
/** Static recordings published by Volcengine and BytePlus for their stock TTS voices: the folders they are in. */
export const DOUBAO_SAMPLES = 'https://lf3-static.bytednsdoc.com/obj/eden-cn/lm_hz_ihsph/ljhwZthlaukjlkulzlp/portal/bigtts/';
export const BYTEPLUS_SAMPLES = 'https://sf-bpcms.bytepluscdn.com/obj/byteplus-public-aiso/cloud-universal-doc/';
/** TTS 3.0's voice list links each voice's recording in Volcengine's own documents' folder. */
export const TTS3_SAMPLES = 'https://portal.volccdn.com/obj/volcfe/cloud-universal-doc/';
/** Where its official recordings are (contract.mjs `samples`): the library plays one only from a file right in one. */
export const SAMPLE_FOLDERS = Object.freeze([DOUBAO_SAMPLES, BYTEPLUS_SAMPLES, TTS3_SAMPLES]);

/** An official recording's address as it is, or null: a file right in one of the folders, named as theirs are. @param {string} source */
export function doubaoSampleUrl(source) {
  return SAMPLE_FOLDERS.some((folder) => source.startsWith(folder) && /^[\w-]+\.(?:mp3|wav)$/.test(source.slice(folder.length))) ? source : null;
}

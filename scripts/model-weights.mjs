// Apply the same check to the npm tarball and the desktop app's installed dependencies.
// ONNX Runtime and MediaPipe ship as code and WASM. Their weights live in the user's cache.
export const modelWeights = /\.(?:onnx(?:[._]data)?|ort|tflite|task|safetensors|gguf|ggml|ckpt|pth|pt|mlmodelc?|mlpackage)(?:$|[/\\])|(?:^|[/\\])(?:pytorch_model|model|ggml-[^/\\]+)\.bin$|(?:^|[/\\])sam2-constants\.json$/i;

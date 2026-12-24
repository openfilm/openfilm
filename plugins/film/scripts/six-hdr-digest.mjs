import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

// A long 4K original can exceed Node's single-buffer limit. Hash one
// camera at a time, before launching Electron or starting any timers.
export async function sourceDigest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 ** 2 }))
    hash.update(chunk);
  return hash.digest("hex");
}

// Reads QR codes from camera frames on a thread of its own (see
// qrCodeReader.ts), so that reading one, which can take a second or more,
// never holds up the server's other requests.
import { createRequire } from "node:module";
import { parentPort } from "node:worker_threads";

/** A frame to read, as qrCodeReader.ts sends it. */
interface Frame {
  id: number;
  pixels: Uint8Array;
  width: number;
  height: number;
}

// jsqr is a CommonJS module, whose type definitions describe an ES module.
const require = createRequire(import.meta.url);
const jsQR = require("jsqr") as (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: { inversionAttempts: "dontInvert" }
) => { data: string } | null;

parentPort?.on("message", ({ id, pixels, width, height }: Frame) => {
  // Printed codes are dark on light; not looking for the reverse halves the
  // time, as the website's own scanner does.
  const code = jsQR(
    new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength),
    width,
    height,
    { inversionAttempts: "dontInvert" }
  );
  parentPort?.postMessage({ id, code: code?.data || undefined });
});

import { Worker } from "node:worker_threads";

/**
 * The most pixels a scanned frame may have: 1280 by 720, as the website's
 * scanner captures, either way up. Reading a frame takes time in proportion
 * to its size; this keeps it to about half a second.
 */
export const MAXIMUM_SCAN_PIXELS = 1280 * 720;

/** What a frame read on the worker became. */
interface Reading {
  id: number;
  code: string | undefined;
}

/** The thread frames are read on, started when first needed. */
let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<
  number,
  { resolve: (code: string | undefined) => void; reject: (err: Error) => void }
>();

/**
 * Gets the thread frames are read on, starting it if it isn't running. It
 * reads one frame at a time, so many frames at once wait for each other,
 * not the server. It keeps the process running only while it has frames to
 * read.
 * @returns the worker
 */
function reader(): Worker {
  if (worker) {
    return worker;
  }
  // Beside this file: the TypeScript source when that's what runs, as in
  // the tests, and the compiled JavaScript otherwise.
  const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
  const started = new Worker(
    new URL(`./qrCodeWorker.${extension}`, import.meta.url)
  );
  started.on("message", ({ id, code }: Reading) => {
    waiting.get(id)?.resolve(code);
    waiting.delete(id);
    if (waiting.size === 0) {
      started.unref();
    }
  });
  const fail = (err: Error) => {
    worker = undefined;
    for (const frame of waiting.values()) {
      frame.reject(err);
    }
    waiting.clear();
  };
  started.on("error", fail);
  started.on("exit", (code) =>
    fail(new Error(`The QR code reader stopped (exit code ${code})`))
  );
  worker = started;
  return started;
}

/**
 * Reads the activation code from a scanned QR code image: the raw RGBA
 * pixels of a camera frame, no bigger than MAXIMUM_SCAN_PIXELS.
 * @param pixels the frame's pixels
 * @param width the frame's width, in pixels
 * @param height the frame's height, in pixels
 * @returns the code the QR code holds, or undefined if none can be read
 */
export async function readQRCode(
  pixels: Buffer,
  width: number,
  height: number
): Promise<string | undefined> {
  // The size comes from the client, so it must match the pixels sent.
  if (
    pixels.length !== width * height * 4 ||
    width * height > MAXIMUM_SCAN_PIXELS
  ) {
    return undefined;
  }
  const id = nextId++;
  return await new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    const thread = reader();
    // Held open until every frame is read (see reader).
    thread.ref();
    thread.postMessage({ id, pixels, width, height });
  });
}

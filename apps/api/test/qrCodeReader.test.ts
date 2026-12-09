// The QR code reader reads frames on a worker thread, which must keep the
// process running while it has frames to read, and only then: shutting down
// waits for nothing else to be running.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const run = promisify(execFile);
const READER = path.join(
  import.meta.dirname,
  "../src/middleware/qrCodeReader.ts"
);

let folder = "";

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "qr-code-reader-"));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("the QR code reader", () => {
  it("keeps a process running while it reads a frame, and lets it end after", async () => {
    // A process that reads one blank frame and has nothing else to do. If
    // the worker let it end too soon, it would print nothing; if the worker
    // held it open, it would never end, and this would time out.
    const script = path.join(folder, "read.mjs");
    await writeFile(
      script,
      `const { readQRCode } = await import(${JSON.stringify(READER)});
       console.log(String(await readQRCode(Buffer.alloc(4 * 64 * 64, 255), 64, 64)));`
    );

    const { stdout } = await run(process.execPath, [script], {
      timeout: 60_000,
    });

    expect(stdout.trim()).toBe("undefined");
  }, 90_000);
});

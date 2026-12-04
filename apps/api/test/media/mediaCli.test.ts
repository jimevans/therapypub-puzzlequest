// The media commands: importing a folder of media into the media store, as
// moving to a new server does, and listing the store.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "../../src/media/cli.js";
import { FolderMediaStore } from "../../src/media/index.js";
import { textOf } from "./mediaStoreContract.js";

let folder: string;
let store: FolderMediaStore;
let output: string[];

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "questoffscreen-media-cli-"));
  store = new FolderMediaStore(path.join(folder, "store"));
  output = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    output.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    output.push(String(chunk));
    return true;
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

describe("importing a folder of media", () => {
  it("copies every file into the store, including those in folders, replacing any of the same name", async () => {
    const old = path.join(folder, "puzzleData");
    await mkdir(path.join(old, "audio"), { recursive: true });
    await writeFile(path.join(old, "riddle.png"), "a new picture");
    await writeFile(path.join(old, "audio", "clue.mp3"), "a sound");
    await store.put("riddle.png", Buffer.from("an old picture"));
    await store.put("kept.webm", Buffer.from("a film"));

    expect(await run(["import", old], store)).toBe(0);

    expect(await store.list()).toEqual([
      { name: "audio/clue.mp3", bytes: 7 },
      { name: "kept.webm", bytes: 6 },
      { name: "riddle.png", bytes: 13 },
    ]);
    expect(await textOf(store, "riddle.png")).toBe("a new picture");
    expect(output.join("")).toContain(
      `Copied 2 files (20 bytes) from ${path.resolve(old)} into ${store.location}`
    );
  });

  it("refuses a folder with nothing in it, or none at all", async () => {
    expect(await run(["import", path.join(folder, "missing")], store)).toBe(1);

    expect(output.join("")).toContain("There are no files in");
    expect(await store.list()).toEqual([]);
  });
});

describe("listing the store", () => {
  it("lists each file with its size, then how many", async () => {
    await store.put("riddle.png", Buffer.from("a picture"));

    expect(await run(["list"], store)).toBe(0);

    expect(output.join("")).toBe(
      `riddle.png\t9\n1 files in ${store.location}\n`
    );
  });
});

it("says how to use it when the command isn't one it knows", async () => {
  for (const args of [[], ["import"], ["import", "a", "b"], ["list", "x"]]) {
    expect(await run(args, store)).toBe(2);
  }
  expect(output.join("")).toContain("Usage:");
});

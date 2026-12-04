// What every media store does, whichever kind it is. Each kind's tests run
// these against a store of that kind, then test how it serves files, which
// differs.
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MediaStore } from "../../src/media/index.js";

/**
 * Reads all of a store's file as text.
 * @param store the store
 * @param name the file's name
 * @returns its text
 */
export async function textOf(store: MediaStore, name: string): Promise<string> {
  const chunks = (await (await store.read(name)).toArray()) as Buffer[];
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * A body that sends some bytes, then fails, as an upload cut short does.
 * @param text the bytes sent first
 * @returns the body
 */
function failingBody(text: string): Readable {
  return new Readable({
    read() {
      this.push(text);
      this.destroy(new Error("cut short"));
    },
  });
}

/**
 * Tests what every media store does.
 * @param kind the kind of store, for the tests' names
 * @param makeStore makes an empty store for a test
 * @param removeStore removes a store a test made
 * @param skip whether to skip them, as when a service they need isn't there
 */
export function describeMediaStore(
  kind: string,
  makeStore: () => Promise<MediaStore>,
  removeStore: (store: MediaStore) => Promise<void>,
  skip = false
): void {
  describe.skipIf(skip)(`a ${kind} media store`, () => {
    let store: MediaStore;

    beforeEach(async () => {
      store = await makeStore();
    });

    afterEach(async () => {
      await removeStore(store);
    });

    it("starts empty", async () => {
      expect(await store.list()).toEqual([]);
    });

    it("keeps files from streams and from bytes, and reads them back", async () => {
      await store.put("riddle.png", Readable.from(["a ", "picture"]));
      await store.put("tune.mp3", Buffer.from("a sound"));

      expect(await textOf(store, "riddle.png")).toBe("a picture");
      expect(await textOf(store, "tune.mp3")).toBe("a sound");
    });

    it("lists its files by name, with their sizes, including those in folders", async () => {
      await store.put("tune.mp3", Buffer.from("a sound"));
      await store.put("audio/clue.mp3", Buffer.from("a clue"));
      await store.put("riddle.png", Buffer.from("a picture"));

      expect(await store.list()).toEqual([
        { name: "audio/clue.mp3", bytes: 6 },
        { name: "riddle.png", bytes: 9 },
        { name: "tune.mp3", bytes: 7 },
      ]);
    });

    it("replaces a file of the same name", async () => {
      await store.put("riddle.png", Buffer.from("the first picture"));
      await store.put("riddle.png", Buffer.from("the second"));

      expect(await textOf(store, "riddle.png")).toBe("the second");
      expect(await store.list()).toEqual([{ name: "riddle.png", bytes: 10 }]);
    });

    it("keeps the old file when a replacement fails part way", async () => {
      await store.put("riddle.png", Buffer.from("the whole picture"));

      await expect(
        store.put("riddle.png", failingBody("half a"))
      ).rejects.toThrow("cut short");

      expect(await textOf(store, "riddle.png")).toBe("the whole picture");
      expect(await store.list()).toEqual([{ name: "riddle.png", bytes: 17 }]);
    });

    it("keeps nothing when a new file fails part way", async () => {
      await expect(
        store.put("riddle.png", failingBody("half a"))
      ).rejects.toThrow("cut short");

      expect(await store.list()).toEqual([]);
    });

    it("refuses to read a file it doesn't have", async () => {
      await expect(store.read("missing.png")).rejects.toThrow();
    });

    it("removes a file, and doesn't mind one that isn't there", async () => {
      await store.put("riddle.png", Buffer.from("a picture"));
      await store.put("tune.mp3", Buffer.from("a sound"));

      await store.remove("riddle.png");
      await store.remove("missing.png");

      expect(await store.list()).toEqual([{ name: "tune.mp3", bytes: 7 }]);
    });

    it("removes every file", async () => {
      await store.put("riddle.png", Buffer.from("a picture"));
      await store.put("audio/clue.mp3", Buffer.from("a clue"));

      await store.removeAll();

      expect(await store.list()).toEqual([]);
      await store.put("tune.mp3", Buffer.from("still usable"));
      expect(await textOf(store, "tune.mp3")).toBe("still usable");
    });
  });
}

// Media kept in a folder on the server.
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FolderMediaStore, MEDIA_ROUTE } from "../../src/media/index.js";
import { describeMediaStore } from "./mediaStoreContract.js";

/**
 * Makes a folder store in a new, empty folder.
 * @returns the store
 */
async function makeStore(): Promise<FolderMediaStore> {
  const folder = await mkdtemp(path.join(tmpdir(), "questoffscreen-media-"));
  // The store's own folder doesn't exist yet: it's made when first needed.
  return new FolderMediaStore(path.join(folder, "media"));
}

describeMediaStore("folder", makeStore, async (store) => {
  await rm(path.dirname(store.location), { recursive: true, force: true });
});

describe("a folder media store", () => {
  let store: FolderMediaStore;

  beforeEach(async () => {
    store = await makeStore();
  });

  afterEach(async () => {
    await rm(path.dirname(store.location), { recursive: true, force: true });
  });

  it("refuses names that lead out of its folder", async () => {
    for (const name of ["../escape.png", "audio/../../escape.png", "/etc/x"]) {
      await expect(store.put(name, Buffer.from("x"))).rejects.toThrow(
        "leads out of its folder"
      );
      await expect(store.read(name)).rejects.toThrow("leads out of its folder");
      await expect(store.remove(name)).rejects.toThrow(
        "leads out of its folder"
      );
    }
    expect(await readdir(path.dirname(store.location))).toEqual([]);
  });

  it("leaves no partial file behind when a file fails part way", async () => {
    await store.put("riddle.png", Buffer.from("a picture"));
    const body = new Readable({
      read() {
        this.destroy(new Error("cut short"));
      },
    });

    await expect(store.put("tune.mp3", body)).rejects.toThrow("cut short");

    expect(await readdir(store.location)).toEqual(["riddle.png"]);
  });

  describe("serving files", () => {
    function app() {
      return express().use(MEDIA_ROUTE, store.serve);
    }

    it("sends a file at its path", async () => {
      await store.put("riddle.png", Buffer.from("a picture"));

      const response = await request(app()).get("/puzzleData/riddle.png");

      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toBe("image/png");
      expect(response.body.toString()).toBe("a picture");
    });

    it("doesn't send a file still being written", async () => {
      await store.put("riddle.png", Buffer.from("a picture"));
      await writeFile(path.join(store.location, ".partial-x"), "half");

      const response = await request(app()).get("/puzzleData/.partial-x");

      expect(response.status).toBe(404);
      expect(await store.list()).toEqual([{ name: "riddle.png", bytes: 9 }]);
    });
  });
});

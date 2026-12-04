// Media kept in a bucket of an S3-compatible service. Most of these tests
// need one: start the test server with scripts/start-s3-test-server.sh and
// load .s3-test-server/env into the environment. Without it they're skipped,
// except those that need no server.
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.js";
import {
  FolderMediaStore,
  MEDIA_ROUTE,
  S3MediaStore,
  type S3MediaStoreOptions,
  createMediaStore,
} from "../../src/media/index.js";
import { describeMediaStore, textOf } from "./mediaStoreContract.js";

const server = process.env.PQ_TEST_S3_ENDPOINT
  ? {
      endpoint: process.env.PQ_TEST_S3_ENDPOINT,
      bucket: process.env.PQ_TEST_S3_BUCKET ?? "media-test",
      accessKeyId: process.env.PQ_TEST_S3_ACCESS_KEY_ID ?? "",
      secretAccessKey: process.env.PQ_TEST_S3_SECRET_ACCESS_KEY ?? "",
    }
  : undefined;

const PUBLIC_URL = "https://media.example.com";

/**
 * The options for a store in the test server's bucket, in a folder of its
 * own, so tests don't see each other's files.
 * @returns the options
 */
function testOptions(): S3MediaStoreOptions {
  return {
    bucket: server?.bucket ?? "media-test",
    region: "us-east-1",
    endpoint: server?.endpoint ?? "http://127.0.0.1:1",
    accessKeyId: server?.accessKeyId ?? "key",
    secretAccessKey: server?.secretAccessKey ?? "secret",
    prefix: `test-${randomUUID()}`,
    publicUrl: PUBLIC_URL,
  };
}

describeMediaStore(
  "S3",
  async () => new S3MediaStore(testOptions()),
  async (store) => store.removeAll(),
  server === undefined
);

describe("an S3 media store", () => {
  describe("serving files", () => {
    function app(options: Partial<S3MediaStoreOptions> = {}) {
      const store = new S3MediaStore({ ...testOptions(), ...options });
      return express().use(MEDIA_ROUTE, store.serve);
    }

    it("redirects to the file's public address, asking browsers to check again each time", async () => {
      const response = await request(
        app({ prefix: "site/media", publicUrl: PUBLIC_URL })
      ).get("/puzzleData/riddle.png");

      expect(response.status).toBe(302);
      expect(response.headers.location).toBe(
        `${PUBLIC_URL}/site/media/riddle.png`
      );
      expect(response.headers["cache-control"]).toBe("no-cache");
    });

    it("redirects to a file at the bucket's top without a prefix", async () => {
      const response = await request(app({ prefix: undefined })).get(
        "/puzzleData/riddle.png"
      );

      expect(response.headers.location).toBe(`${PUBLIC_URL}/riddle.png`);
    });

    it("keeps a name's spaces and other characters escaped", async () => {
      const response = await request(app({ prefix: undefined })).get(
        "/puzzleData/old%20pier%20%23%3F.png"
      );

      expect(response.headers.location).toBe(
        `${PUBLIC_URL}/old%20pier%20%23%3F.png`
      );
    });

    it("doesn't redirect names that lead out of the store, or that are malformed", async () => {
      for (const path of [
        "/puzzleData/..%2Fsecret.png",
        "/puzzleData/a%2F%2Fb.png",
        "/puzzleData/%E0%A4%A.png",
        "/puzzleData/",
      ]) {
        const response = await request(app()).get(path);

        expect(response.status, path).toBe(404);
      }
    });

    it("doesn't redirect anything but reading", async () => {
      const response = await request(app()).post("/puzzleData/riddle.png");

      expect(response.status).toBe(404);
    });
  });

  it("refuses names that lead out of the store, before asking the service", async () => {
    const store = new S3MediaStore(testOptions());

    for (const name of ["../escape.png", "audio/../x.png", "/x.png", "a//b"]) {
      await expect(store.put(name, Buffer.from("x"))).rejects.toThrow(
        "leads out of its bucket"
      );
      await expect(store.read(name)).rejects.toThrow("leads out of its bucket");
    }
  });

  describe.skipIf(server === undefined)("in the service", () => {
    /** Over the 5 MB a part, so it's uploaded in parts. */
    const LARGE = 6 * 1024 * 1024 + 1;

    function client() {
      return new S3Client({
        region: "us-east-1",
        endpoint: server!.endpoint,
        forcePathStyle: true,
        credentials: {
          accessKeyId: server!.accessKeyId,
          secretAccessKey: server!.secretAccessKey,
        },
      });
    }

    it("keeps each file with its content type, asking caches to check again", async () => {
      const options = testOptions();
      const store = new S3MediaStore(options);
      try {
        await store.put("riddle.png", Buffer.from("a picture"));
        await store.put("tune.MP3", Buffer.from("a sound"));

        for (const [name, type] of [
          ["riddle.png", "image/png"],
          ["tune.MP3", "audio/mpeg"],
        ]) {
          const head = await client().send(
            new HeadObjectCommand({
              Bucket: options.bucket,
              Key: `${options.prefix}/${name}`,
            })
          );
          expect(head.ContentType, name).toBe(type);
          expect(head.CacheControl, name).toBe("no-cache");
        }
      } finally {
        await store.removeAll();
      }
    });

    it("keeps a large file, uploaded in parts, whole", async () => {
      const store = new S3MediaStore(testOptions());
      const film = Buffer.alloc(LARGE, "film");
      try {
        await store.put("film.mp4", Readable.from([film]));

        const kept = createHash("sha256");
        for await (const chunk of await store.read("film.mp4")) {
          kept.update(chunk as Buffer);
        }
        expect(kept.digest("hex")).toBe(
          createHash("sha256").update(film).digest("hex")
        );
        expect(await store.list()).toEqual([
          { name: "film.mp4", bytes: LARGE },
        ]);
      } finally {
        await store.removeAll();
      }
    });

    it("keeps the old file when a large replacement fails after some parts", async () => {
      const store = new S3MediaStore(testOptions());
      try {
        await store.put("film.mp4", Buffer.from("the whole film"));
        const failing = new Readable({
          read() {
            this.push(Buffer.alloc(LARGE, "part"));
            this.destroy(new Error("cut short"));
          },
        });

        await expect(store.put("film.mp4", failing)).rejects.toThrow(
          "cut short"
        );

        expect(await textOf(store, "film.mp4")).toBe("the whole film");
      } finally {
        await store.removeAll();
      }
    });
  });
});

describe("choosing the media store", () => {
  const required = { PQ_MONGODB_URI: "mongodb://localhost:27017/test" };

  it("is the server's folder when no bucket is set", () => {
    expect(createMediaStore(parseConfig(required))).toBeInstanceOf(
      FolderMediaStore
    );
  });

  it("is the bucket when one is set", () => {
    const store = createMediaStore(
      parseConfig({
        ...required,
        PQ_MEDIA_S3_BUCKET: "media",
        PQ_MEDIA_S3_REGION: "auto",
        PQ_MEDIA_S3_ACCESS_KEY_ID: "key",
        PQ_MEDIA_S3_SECRET_ACCESS_KEY: "secret",
        PQ_MEDIA_S3_PREFIX: "site",
        PQ_MEDIA_PUBLIC_URL: PUBLIC_URL,
      })
    );

    expect(store).toBeInstanceOf(S3MediaStore);
    expect(store.location).toBe("s3://media/site/");
  });
});

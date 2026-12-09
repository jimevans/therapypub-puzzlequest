// The site with its media kept in a bucket: uploading, showing, printing,
// and backing up and restoring media, through the S3 media store. These need
// the S3 test server (scripts/start-s3-test-server.sh, with
// .s3-test-server/env loaded); without it they're skipped.
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Express } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import request from "supertest";
import { startSessions } from "../sessions.js";

const endpoint = process.env.PQ_TEST_S3_ENDPOINT;
const bucket = process.env.PQ_TEST_S3_BUCKET ?? "media-test";
const prefix = `site-${randomUUID()}`;
const publicUrl = `${endpoint}/${bucket}`;
if (endpoint) {
  // Read once, when the settings are first imported, below.
  Object.assign(process.env, {
    PQ_MEDIA_S3_BUCKET: bucket,
    PQ_MEDIA_S3_REGION: "us-east-1",
    PQ_MEDIA_S3_ENDPOINT: endpoint,
    PQ_MEDIA_S3_ACCESS_KEY_ID: process.env.PQ_TEST_S3_ACCESS_KEY_ID,
    PQ_MEDIA_S3_SECRET_ACCESS_KEY: process.env.PQ_TEST_S3_SECRET_ACCESS_KEY,
    PQ_MEDIA_S3_PREFIX: prefix,
    PQ_MEDIA_PUBLIC_URL: publicUrl,
  });
}

const { createApp } = await import("../../src/createApp.js");
const { PuzzleModel } = await import("../../src/models/puzzle.model.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");
const QuestService = await import("../../src/services/quest.service.js");
const { MAXIMUM_PUZZLE_MEDIA_BYTES } =
  await import("../../src/middleware/upload.js");
const { FolderMediaStore, S3MediaStore, mediaStore } =
  await import("../../src/media/index.js");
const { createBackup, restoreBackup } =
  await import("../../src/backup/backup.js");
const { textOf } = await import("../media/mediaStoreContract.js");

describe.skipIf(!endpoint)("media kept in a bucket", () => {
  let mongoServer: MongoMemoryServer;
  let app: Express;
  let token: string;

  beforeAll(async () => {
    mongoServer = await startTestDatabase();
    await mongoose.connect(mongoServer.getUri("site"));
    app = createApp();
  }, 120000);

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await mongoose.connection.db!.dropDatabase();
    await UserModel.create({
      userName: "admin",
      displayName: "Admin",
      email: "admin@example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.ADMIN,
    });
    token = (await startSessions("admin")).admin;
  });

  afterEach(async () => {
    await mediaStore.removeAll();
  });

  function upload(contents: Buffer) {
    return request(app)
      .post("/api/v1/puzzle-media")
      .set("Authorization", `Bearer ${token}`)
      .field("puzzleName", "riddle")
      .field("fileExtension", "png")
      .attach("binary", contents, "riddle.png");
  }

  it("is the bucket", () => {
    expect(mediaStore).toBeInstanceOf(S3MediaStore);
  });

  it("keeps an upload in the bucket, and shows it by redirecting there", async () => {
    const response = await upload(Buffer.from("a picture"));

    expect(response.status).toBe(201);
    // Named after the puzzle, with a random part no one can guess.
    const { path } = response.body as { path: string };
    expect(path).toMatch(/^\/puzzleData\/riddle-[0-9a-f]{12}\.png$/);
    const name = path.slice("/puzzleData/".length);
    expect(await textOf(mediaStore, name)).toBe("a picture");

    const shown = await request(app).get(path);
    expect(shown.status).toBe(302);
    expect(shown.headers.location).toBe(`${publicUrl}/${prefix}/${name}`);
  });

  it("lets pages play media from the bucket", async () => {
    const response = await request(app).get("/");

    const policy = response.headers["content-security-policy"] as string;
    const origin = new URL(publicUrl).origin;
    expect(policy).toMatch(new RegExp(`media-src [^;]*${origin}`));
    expect(policy).toMatch(new RegExp(`img-src [^;]*${origin}`));
  });

  it("keeps the puzzle's file when a replacement is too large", async () => {
    const first = await upload(Buffer.from("a picture"));
    expect(first.status).toBe(201);
    const name = (first.body as { path: string }).path.slice(
      "/puzzleData/".length
    );

    const response = await upload(Buffer.alloc(MAXIMUM_PUZZLE_MEDIA_BYTES + 1));

    expect(response.status).toBe(413);
    expect((await mediaStore.list()).map((file) => file.name)).toEqual([name]);
    expect(await textOf(mediaStore, name)).toBe("a picture");
  }, 60000);

  it("prints an image puzzle's picture from the bucket", async () => {
    await mediaStore.put("riddle.png", Buffer.from("a picture"));
    await UserModel.create({
      userName: "player",
      displayName: "Player",
      email: "player@example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.USER,
    });
    await PuzzleModel.create({
      name: "riddle",
      displayName: "Riddle",
      type: 1,
      text: "/puzzleData/riddle.png",
      solutionKeyword: "pier",
      solutionDisplayText: "The pier",
    });
    expect(
      await QuestService.createQuest({
        name: "trail",
        displayName: "Trail",
        entrants: [{ kind: "user", name: "player" }],
        puzzles: [{ puzzleName: "riddle" }],
      })
    ).toEqual({ status: "success", statusCode: 200 });
    const images: unknown[] = [];
    const pdfDoc = new Proxy({} as PDFKit.PDFDocument, {
      get(_target, method) {
        return (...args: unknown[]) => {
          if (method === "image") {
            images.push(args[0]);
          }
          return pdfDoc;
        };
      },
    });

    await QuestService.getQuestRunBook("trail", pdfDoc);

    expect(images).toEqual([Buffer.from("a picture")]);
  });

  it("takes a backup's media from a folder, as moving to a bucket does", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "questoffscreen-move-"));
    try {
      const oldMedia = path.join(folder, "puzzleData");
      const folderStore = new FolderMediaStore(oldMedia);
      await folderStore.put("riddle.png", Buffer.from("a picture"));
      await folderStore.put("audio/clue.mp3", Buffer.from("a sound"));
      await writeFile(path.join(folder, "unrelated"), "not media");
      const backup = await createBackup({
        db: mongoose.connection.db!,
        media: folderStore,
        backupsDirectory: path.join(folder, "backups"),
        commit: "abc123",
      });

      await restoreBackup({
        backup,
        connection: mongoose.connection,
        media: mediaStore,
        confirm: "site",
      });

      expect(await mediaStore.list()).toEqual([
        { name: "audio/clue.mp3", bytes: 7 },
        { name: "riddle.png", bytes: 9 },
      ]);
      expect(await textOf(mediaStore, "audio/clue.mp3")).toBe("a sound");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }, 30000);
});

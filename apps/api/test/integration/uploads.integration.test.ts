// Multipart upload endpoints, exercised over HTTP through createApp() so that
// the real multer configuration in the routes is used.
import { existsSync } from "fs";
import { readdir, readFile, rm } from "fs/promises";
import path from "path";
import type { Express } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import QRCode from "qrcode";
import request from "supertest";
import { recordLogs } from "../logs.js";
import { startSessions } from "../sessions.js";

const { createApp } = await import("../../src/createApp.js");
const { PuzzleModel, PuzzleType } =
  await import("../../src/models/puzzle.model.js");
const { mediaStore } = await import("../../src/media/index.js");
const { QuestModel, QuestPuzzleStatus } =
  await import("../../src/models/quest.model.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");
const QuestService = await import("../../src/services/quest.service.js");
const { questEventBus } = await import("../../src/events/questEventBus.js");
const { MAXIMUM_ACTIVATION_IMAGE_BYTES, MAXIMUM_PUZZLE_MEDIA_BYTES } =
  await import("../../src/middleware/upload.js");
const { activationRateLimiter } =
  await import("../../src/middleware/rateLimiter.js");

const puzzleDataDirectory = path.join(
  import.meta.dirname,
  "../../../../storage/puzzleData"
);
/** What this file's uploads are named: upload-test and a random part. */
const UPLOADED = /^upload-test-[0-9a-f]{12}\.png$/;

/**
 * Lists the files this file's tests have uploaded.
 * @returns their names
 */
async function uploadedFiles(): Promise<string[]> {
  return (await readdir(puzzleDataDirectory)).filter((name) =>
    name.startsWith("upload-test")
  );
}

/**
 * Reads an uploaded file, by the path the upload answered with.
 * @param mediaPath the path, such as /puzzleData/upload-test-….png
 * @returns its contents
 */
async function readUploaded(mediaPath: string): Promise<string> {
  return await readFile(
    path.join(puzzleDataDirectory, path.basename(mediaPath)),
    "utf8"
  );
}

let mongoServer: MongoMemoryServer | undefined;
let app: Express;

beforeAll(async () => {
  mongoServer = await startTestDatabase();
  await mongoose.connect(mongoServer.getUri());
  app = createApp();
}, 120000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

beforeEach(async () => {
  await UserModel.deleteMany({});
  await PuzzleModel.deleteMany({});
  await QuestModel.deleteMany({});
  await UserModel.create([
    {
      userName: "player",
      displayName: "Player",
      email: "player@example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.USER,
    },
    {
      userName: "admin",
      displayName: "Admin",
      email: "admin@example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.ADMIN,
    },
  ]);
});

afterEach(async () => {
  for (const name of await uploadedFiles()) {
    await rm(path.join(puzzleDataDirectory, name), { force: true });
  }
});

/** The session token of the user the next requests come from. */
let signedInToken = "";

/**
 * Makes the next requests come from the given user, who must exist.
 * @param userName the user name
 */
async function signInAs(userName: string): Promise<void> {
  signedInToken = (await startSessions(userName))[userName];
}

/** An image in the RGBA pixel format of a canvas. */
interface PixelImage {
  data: Buffer;
  width: number;
  height: number;
}

/**
 * Renders text as a QR code in the RGBA pixel format that the activation
 * page sends from its camera canvas.
 * @param text the text to encode
 * @returns the image
 */
function renderQrCodePixels(text: string): PixelImage {
  const { modules } = QRCode.create(text);
  const scale = 4;
  const margin = 4;
  const size = (modules.size + margin * 2) * scale;
  const data = Buffer.alloc(size * size * 4, 0xff);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const moduleX = Math.floor(x / scale) - margin;
      const moduleY = Math.floor(y / scale) - margin;
      const dark =
        moduleX >= 0 &&
        moduleY >= 0 &&
        moduleX < modules.size &&
        moduleY < modules.size &&
        modules.get(moduleY, moduleX);
      if (dark) {
        data.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
      }
    }
  }
  return { data, width: size, height: size };
}

describe("POST /api/v1/quests/{questName}/puzzles/{puzzleName}/activation", () => {
  let activationCode: string;

  beforeEach(async () => {
    await PuzzleModel.create({
      name: "colors",
      displayName: "Colors",
      solutionKeyword: "red",
      solutionDisplayText: "Red",
    });
    await QuestService.createQuest({
      name: "test-quest",
      entrants: [{ kind: "user", name: "player" }],
      puzzles: [{ puzzleName: "colors" }],
    });
    await QuestService.startQuest("test-quest");
    const quest = await QuestModel.findOne({ name: "test-quest" }).lean();
    activationCode = quest!.puzzles[0].activationCode;
    await signInAs("player");
    // Failed attempts in earlier tests count towards the limit.
    await activationRateLimiter.resetKey("player");
    await activationRateLimiter.resetKey("admin");
  });

  function sendCode(code: string): request.Test {
    return request(app)
      .post("/api/v1/quests/test-quest/puzzles/colors/activation")
      .set("Authorization", `Bearer ${signedInToken}`)
      .send({ activationCode: code });
  }

  it("limits failed attempts by each user", async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      expect((await sendCode("wrong")).status).toBe(422);
    }

    // Even the right code is refused once the limit is reached.
    const limited = await sendCode(activationCode);
    expect(limited.status).toBe(429);
    expect(JSON.parse(limited.text).type).toBe("/problems/too-many-requests");

    // Other users, who may share the player's network, are not affected.
    await signInAs("admin");
    expect((await sendCode("wrong")).status).not.toBe(429);
  });

  it("does not count successful activations towards the limit", async () => {
    for (let attempt = 0; attempt < 19; attempt++) {
      await sendCode("wrong");
    }

    expect((await sendCode(activationCode)).status).toBe(200);
    expect((await sendCode("wrong")).status).not.toBe(429);
  });

  function sendImage(image: PixelImage): request.Test {
    // Same field order as activate.js: dimensions first, then the pixels.
    return request(app)
      .post("/api/v1/quests/test-quest/puzzles/colors/activation")
      .set("Authorization", `Bearer ${signedInToken}`)
      .field("height", String(image.height))
      .field("width", String(image.width))
      .attach("image", image.data, "blob");
  }

  it("activates the puzzle from a scanned QR code image", async () => {
    const response = await sendImage(renderQrCodePixels(activationCode));

    expect(response.status).toBe(200);
    expect(JSON.parse(response.text)).toEqual({
      activationTime: expect.any(String),
    });
    const quest = await QuestModel.findOne({ name: "test-quest" }).lean();
    expect(quest!.entries[0]!.puzzles[0].status).toBe(
      QuestPuzzleStatus.IN_PROGRESS
    );
  });

  it("leaves the page that scanned it out of the live update", async () => {
    const image = renderQrCodePixels(activationCode);
    const handler = vi.fn();
    const stop = questEventBus.subscribe(handler);
    try {
      const response = await request(app)
        .post("/api/v1/quests/test-quest/puzzles/colors/activation")
        .set("Authorization", `Bearer ${signedInToken}`)
        .field("height", String(image.height))
        .field("width", String(image.width))
        .field("connectionId", "scanner-1")
        .attach("image", image.data, "blob");
      expect(response.status).toBe(200);
    } finally {
      stop();
    }

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: "scanner-1" })
    );
  });

  it("reports a scan without its size as unreadable", async () => {
    const image = renderQrCodePixels(activationCode);

    const response = await request(app)
      .post("/api/v1/quests/test-quest/puzzles/colors/activation")
      .set("Authorization", `Bearer ${signedInToken}`)
      .attach("image", image.data, "blob");

    expect(response.status).toBe(422);
    expect(JSON.parse(response.text).type).toBe("/problems/unreadable-qr-code");
  });

  it("reports a scan whose size isn't a size as an invalid request", async () => {
    const response = await sendImage({
      data: Buffer.alloc(4),
      width: 0,
      height: 1,
    });

    expect(response.status).toBe(400);
    expect(JSON.parse(response.text).errors).toEqual([
      { path: "body.width", message: expect.any(String) },
    ]);
  });

  it("rejects a QR code for a different activation code", async () => {
    const response = await sendImage(renderQrCodePixels("not-the-code"));

    expect(response.status).toBe(422);
    expect(JSON.parse(response.text).type).toBe(
      "/problems/wrong-activation-code"
    );
  });

  it("reports an image with no QR code it can read", async () => {
    const blank = {
      data: Buffer.alloc(40 * 40 * 4, 255),
      width: 40,
      height: 40,
    };

    const response = await sendImage(blank);

    expect(response.status).toBe(422);
    expect(JSON.parse(response.text)).toMatchObject({
      type: "/problems/unreadable-qr-code",
      detail: "No QR code could be read from the image",
    });
  });

  it("can't be fooled by an image whose size doesn't match its pixels", async () => {
    const image = renderQrCodePixels(activationCode);

    const response = await sendImage({ ...image, width: image.width * 2 });

    expect(response.status).toBe(422);
    expect(JSON.parse(response.text).type).toBe("/problems/unreadable-qr-code");
  });

  it("still accepts an activation code typed as text", async () => {
    const response = await request(app)
      .post("/api/v1/quests/test-quest/puzzles/colors/activation")
      .set("Authorization", `Bearer ${signedInToken}`)
      .send({ activationCode });

    expect(response.status).toBe(200);
  });

  it("rejects an anonymous request before reading the image", async () => {
    const response = await request(app)
      .post("/api/v1/quests/test-quest/puzzles/colors/activation")
      .field("height", "1")
      .field("width", "1")
      .attach("image", Buffer.alloc(4), "blob");

    expect(response.status).toBe(401);
  });

  it("refuses, as too large, a frame of more pixels than 1280 by 720, without reading it", async () => {
    const response = await sendImage({
      data: Buffer.alloc(4),
      width: 1281,
      height: 720,
    });

    expect(response.status).toBe(413);
    expect(JSON.parse(response.text).detail).toBe(
      "The frame has more than 921600 pixels (1280 by 720)"
    );
  });

  it("reads a frame of 1280 by 720 pixels, either way up", async () => {
    for (const [width, height] of [
      [1280, 720],
      [720, 1280],
    ]) {
      const response = await sendImage({
        data: Buffer.alloc(width * height * 4, 255),
        width,
        height,
      });
      // A blank frame has no code, so it's read and found unreadable.
      expect(response.status).toBe(422);
    }
  });

  it("rejects an image larger than the limit", async () => {
    const response = await sendImage({
      data: Buffer.alloc(MAXIMUM_ACTIVATION_IMAGE_BYTES + 1),
      width: 1,
      height: 1,
    });

    expect(response.status).toBe(413);
    const quest = await QuestModel.findOne({ name: "test-quest" }).lean();
    expect(quest!.entries[0]!.puzzles[0].status).toBe(
      QuestPuzzleStatus.AWAITING_ACTIVATION
    );
  });
});

describe("POST /api/v1/puzzle-media", () => {
  let filesBefore: string[];

  beforeEach(async () => {
    filesBefore = await readdir(puzzleDataDirectory);
  });

  function upload({
    puzzleName = "upload-test",
    fileExtension = "png",
    contents = Buffer.from("fake image bytes"),
  } = {}) {
    // Same field order as the puzzle editor: the fields that name the file
    // must arrive before the file itself.
    return request(app)
      .post("/api/v1/puzzle-media")
      .set("Authorization", `Bearer ${signedInToken}`)
      .field("puzzleName", puzzleName)
      .field("fileExtension", fileExtension)
      .attach("binary", contents, `puzzle.${fileExtension}`);
  }

  async function expectNothingWritten() {
    expect(await readdir(puzzleDataDirectory)).toEqual(filesBefore);
  }

  it("saves the file under puzzleData, named for the puzzle with a random part", async () => {
    await signInAs("admin");

    const response = await upload();

    expect(response.status).toBe(201);
    const { path: mediaPath } = JSON.parse(response.text);
    expect(response.headers.location).toBe(mediaPath);
    expect(path.dirname(mediaPath)).toBe("/puzzleData");
    expect(path.basename(mediaPath)).toMatch(UPLOADED);
    expect(await readUploaded(mediaPath)).toBe("fake image bytes");
  });

  it("names each upload differently, so none can be guessed or replaced", async () => {
    await signInAs("admin");

    const first = JSON.parse((await upload()).text).path;
    const second = JSON.parse(
      (await upload({ contents: Buffer.from("other bytes") })).text
    ).path;

    expect(second).not.toBe(first);
    expect(await readUploaded(first)).toBe("fake image bytes");
    expect(await readUploaded(second)).toBe("other bytes");
  });

  it("serves the saved file at the path it answers with", async () => {
    await signInAs("admin");

    const { headers } = await upload();
    const response = await request(app).get(headers.location as string);

    expect(response.status).toBe(200);
    expect(response.body.toString()).toBe("fake image bytes");
  });

  it("stores the extension in lowercase", async () => {
    await signInAs("admin");

    const response = await upload({ fileExtension: "PNG" });

    const mediaPath = JSON.parse(response.text).path;
    expect(mediaPath).toMatch(/\.png$/);
    expect(
      existsSync(path.join(puzzleDataDirectory, path.basename(mediaPath)))
    ).toBe(true);
  });

  it("rejects an anonymous upload without writing anything", async () => {
    const response = await request(app)
      .post("/api/v1/puzzle-media")
      .field("puzzleName", "upload-test")
      .field("fileExtension", "png")
      .attach("binary", Buffer.from("fake image bytes"), "puzzle.png");

    expect(response.status).toBe(401);
    await expectNothingWritten();
  });

  it("rejects an upload from a user who is not an admin without writing anything", async () => {
    await signInAs("player");

    const response = await upload();

    expect(response.status).toBe(403);
    await expectNothingWritten();
  });

  it.each([
    "../outside-test",
    "../../outside-test",
    "nested/outside-test",
    "nested\\outside-test",
    "..",
    ".",
    ".hidden-test",
    "",
    "line\nbreak",
  ])(
    "rejects the puzzle name %j without writing anything",
    async (puzzleName) => {
      await signInAs("admin");
      const target = path.resolve(puzzleDataDirectory, `${puzzleName}.png`);

      const response = await upload({ puzzleName });

      expect(response.status).toBe(400);
      expect(JSON.parse(response.text)).toEqual({
        type: "/problems/invalid-upload",
        title: "Upload not accepted",
        status: 400,
        detail: "Invalid puzzle name for an upload",
      });
      expect(existsSync(target) && target !== puzzleDataDirectory).toBe(false);
      await expectNothingWritten();
    }
  );

  it.each(["html", "js", "svg", "exe", "png/../x", ""])(
    "rejects the file extension %j without writing anything",
    async (fileExtension) => {
      await signInAs("admin");

      const response = await upload({ fileExtension });

      expect(response.status).toBe(400);
      expect(JSON.parse(response.text).detail).toMatch(/cannot be uploaded/);
      await expectNothingWritten();
    }
  );

  it("rejects a file sent before the fields that name it", async () => {
    await signInAs("admin");

    const response = await request(app)
      .post("/api/v1/puzzle-media")
      .set("Authorization", `Bearer ${signedInToken}`)
      .attach("binary", Buffer.from("fake image bytes"), "puzzle.png")
      .field("puzzleName", "upload-test")
      .field("fileExtension", "png");

    expect(response.status).toBe(400);
    await expectNothingWritten();
  });

  it("rejects an upload without a file", async () => {
    await signInAs("admin");

    const response = await request(app)
      .post("/api/v1/puzzle-media")
      .set("Authorization", `Bearer ${signedInToken}`)
      .field("puzzleName", "upload-test")
      .field("fileExtension", "png");

    expect(response.status).toBe(400);
    expect(JSON.parse(response.text)).toMatchObject({
      type: "/problems/invalid-upload",
      detail: "The request must include the file, in the binary field",
    });
  });

  it("rejects a file larger than the limit", async () => {
    await signInAs("admin");

    const response = await upload({
      contents: Buffer.alloc(MAXIMUM_PUZZLE_MEDIA_BYTES + 1),
    });

    expect(response.status).toBe(413);
    expect(JSON.parse(response.text)).toMatchObject({
      type: "/problems/upload-too-large",
      detail: "The uploaded file is too large",
    });
    expect(await uploadedFiles()).toEqual([]);
    // Sending 100 MB can take longer than the default 5 seconds on a busy
    // machine, such as a CI runner measuring coverage.
  }, 30000);

  it("keeps the puzzle's file when a replacement is too large", async () => {
    await signInAs("admin");
    const first = await upload();
    expect(first.status).toBe(201);

    const response = await upload({
      contents: Buffer.alloc(MAXIMUM_PUZZLE_MEDIA_BYTES + 1),
    });

    expect(response.status).toBe(413);
    expect(await uploadedFiles()).toEqual([
      path.basename(JSON.parse(first.text).path),
    ]);
    expect(await readUploaded(JSON.parse(first.text).path)).toBe(
      "fake image bytes"
    );
  }, 30000);
});

describe("a puzzle's media file", () => {
  /**
   * Uploads a file for the media puzzle "pictured", as the editor does.
   * @param contents the file's contents
   * @returns its path
   */
  async function uploadFile(contents: string): Promise<string> {
    const response = await request(app)
      .post("/api/v1/puzzle-media")
      .set("Authorization", `Bearer ${signedInToken}`)
      .field("puzzleName", "upload-test")
      .field("fileExtension", "png")
      .attach("binary", Buffer.from(contents), "picture.png");
    expect(response.status).toBe(201);
    return JSON.parse(response.text).path;
  }

  function showFile(puzzleName: string, mediaPath: string) {
    return request(app)
      .patch(`/api/v1/puzzles/${puzzleName}`)
      .set("Authorization", `Bearer ${signedInToken}`)
      .send({ text: mediaPath });
  }

  async function makePuzzle(name: string, text: string) {
    await PuzzleModel.create({
      name,
      displayName: name,
      type: PuzzleType.IMAGE,
      text,
      solutionKeyword: "red",
      solutionDisplayText: "Red",
    });
  }

  beforeEach(async () => {
    await signInAs("admin");
  });

  it("is removed once its puzzle shows a new one", async () => {
    const old = await uploadFile("old picture");
    await makePuzzle("pictured", old);
    const replacement = await uploadFile("new picture");

    expect((await showFile("pictured", replacement)).status).toBe(200);

    expect(await uploadedFiles()).toEqual([path.basename(replacement)]);
  });

  it("is kept while another puzzle shows it", async () => {
    const shared = await uploadFile("shared picture");
    await makePuzzle("pictured", shared);
    await makePuzzle("also-pictured", shared);
    const replacement = await uploadFile("new picture");

    await showFile("pictured", replacement);

    expect(await readUploaded(shared)).toBe("shared picture");
  });

  it("is removed with its puzzle", async () => {
    await makePuzzle("pictured", await uploadFile("a picture"));

    const response = await request(app)
      .delete("/api/v1/puzzles/pictured")
      .set("Authorization", `Bearer ${signedInToken}`);

    expect(response.status).toBe(204);
    expect(await uploadedFiles()).toEqual([]);
  });

  it("leaves the puzzle changed, logging why, if it can't be removed", async () => {
    const logs = recordLogs();
    const old = await uploadFile("old picture");
    await makePuzzle("pictured", old);
    const replacement = await uploadFile("new picture");
    vi.spyOn(mediaStore, "remove").mockRejectedValueOnce(new Error("busy"));

    expect((await showFile("pictured", replacement)).status).toBe(200);

    expect((await PuzzleModel.findOne({ name: "pictured" }).lean())!.text).toBe(
      replacement
    );
    expect(logs).toContainEqual(
      expect.objectContaining({ level: "error", event: "media-not-removed" })
    );
  });
});

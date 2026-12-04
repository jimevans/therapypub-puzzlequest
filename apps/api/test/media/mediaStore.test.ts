// What's the same whichever store keeps media.
import { describe, expect, it } from "vitest";
import {
  contentTypeOf,
  mediaNameOf,
  mediaPathOf,
} from "../../src/media/index.js";
import { PUZZLE_MEDIA_EXTENSIONS } from "../../src/middleware/upload.js";

describe("a media file's content type", () => {
  it("follows its extension, whatever its case", () => {
    expect(contentTypeOf("riddle.png")).toBe("image/png");
    expect(contentTypeOf("audio/clue.MP3")).toBe("audio/mpeg");
    expect(contentTypeOf("film.webm")).toBe("video/webm");
  });

  it("is known for every kind of file that can be uploaded", () => {
    for (const extension of PUZZLE_MEDIA_EXTENSIONS) {
      expect(contentTypeOf(`x.${extension}`), extension).toMatch(
        /^(image|audio|video)\//
      );
    }
  });

  it("is plain bytes for any other kind of file", () => {
    for (const name of ["notes.txt", "README", "x.constructor", "x.png/y"]) {
      expect(contentTypeOf(name), name).toBe("application/octet-stream");
    }
  });
});

describe("a media file's path", () => {
  it("is its name under /puzzleData, and back", () => {
    expect(mediaPathOf("riddle.png")).toBe("/puzzleData/riddle.png");
    expect(mediaNameOf("/puzzleData/riddle.png")).toBe("riddle.png");
    expect(mediaNameOf("/puzzleData/audio/clue.mp3")).toBe("audio/clue.mp3");
  });

  it("names no file outside /puzzleData", () => {
    for (const path of [
      "/puzzleData/",
      "/puzzleDatax/riddle.png",
      "https://example.com/riddle.png",
      "riddle.png",
    ]) {
      expect(mediaNameOf(path), path).toBeUndefined();
    }
  });
});

import { randomBytes } from "node:crypto";
import { PassThrough } from "node:stream";
import type { Request, RequestHandler } from "express";
import multer from "multer";
import {
  MEDIA_CONTENT_TYPES,
  type MediaStore,
  mediaStore,
} from "../media/index.js";
import { getErrorMessage, toError } from "../errors.js";
import { MAXIMUM_SCAN_PIXELS } from "./qrCodeReader.js";
import { Problems, type ProblemType } from "../api/problems.js";

/** The largest puzzle media file that can be uploaded, in bytes. */
export const MAXIMUM_PUZZLE_MEDIA_BYTES = 100 * 1024 * 1024;

/**
 * The largest scanned image accepted for puzzle activation, in bytes: the
 * most pixels a frame may have, four bytes each.
 */
export const MAXIMUM_ACTIVATION_IMAGE_BYTES = MAXIMUM_SCAN_PIXELS * 4;

/**
 * File extensions accepted for puzzle media. Each determines the content type
 * the file is served with (see MEDIA_CONTENT_TYPES).
 */
export const PUZZLE_MEDIA_EXTENSIONS = new Set(
  Object.keys(MEDIA_CONTENT_TYPES)
);

/**
 * An error rejecting an upload, reported to the client with its status code.
 */
class UploadError extends Error {
  /** The HTTP status code to respond with. */
  status: number;

  /** Always true: the message is meant for the client (see errorHandler). */
  expose: boolean;

  /** The kind of problem, for the v1 API. */
  problem: ProblemType;

  /**
   * @param problem the kind of problem, whose status is responded with
   * @param message the message for the client
   */
  constructor(problem: ProblemType, message: string) {
    super(message);
    this.problem = problem;
    this.status = problem.status;
    this.expose = true;
  }
}

/**
 * Gets the name to store an uploaded puzzle media file under, or throws if the
 * puzzle name or file extension is unacceptable. The name is the puzzle name
 * plus the lowercased extension: a file directly in the media store, never in
 * a folder of it.
 * @param puzzleName the puzzle name from the request
 * @param fileExtension the file extension from the request
 * @returns the file name
 * @throws {UploadError} if the name or extension is not acceptable
 */
export function getPuzzleMediaFileName(
  puzzleName: unknown,
  fileExtension: unknown
): string {
  if (typeof puzzleName !== "string" || typeof fileExtension !== "string") {
    throw new UploadError(
      Problems.invalidUpload,
      "puzzleName and fileExtension must be sent before the file"
    );
  }
  const extension = fileExtension.toLowerCase();
  if (!PUZZLE_MEDIA_EXTENSIONS.has(extension)) {
    throw new UploadError(
      Problems.invalidUpload,
      `Files of type .${fileExtension} cannot be uploaded`
    );
  }
  const fileName = `${puzzleName}.${extension}`;
  const isSafeName =
    puzzleName !== "" &&
    !puzzleName.startsWith(".") &&
    // eslint-disable-next-line no-control-regex -- rejecting control characters
    !/[/\\\u0000-\u001f\u007f]/.test(puzzleName);
  if (!isSafeName) {
    throw new UploadError(
      Problems.invalidUpload,
      `Invalid puzzle name for an upload`
    );
  }
  return fileName;
}

/**
 * Makes a media file's name impossible to guess, by adding a random part
 * before its extension: riddle.png becomes riddle-1a2b3c4d5e6f.png. Anyone
 * can read a media file by its name, so a player who could guess the name of
 * a stop's file could see it before reaching the stop.
 * @param fileName the name, such as from getPuzzleMediaFileName
 * @returns the name with a random part
 */
export function unguessable(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return `${fileName.slice(0, dot)}-${randomBytes(6).toString("hex")}${fileName.slice(dot)}`;
}

/**
 * Wraps multer middleware so that rejected uploads are reported as client
 * errors: 413 for files that are too large, 400 for anything else multer
 * rejects.
 * @param middleware the multer middleware
 * @returns the wrapped middleware
 */
function reportUploadErrors(middleware: RequestHandler): RequestHandler {
  return (req, res, next) => {
    middleware(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        next(
          err.code === "LIMIT_FILE_SIZE"
            ? new UploadError(
                Problems.uploadTooLarge,
                "The uploaded file is too large"
              )
            : new UploadError(Problems.invalidUpload, getErrorMessage(err))
        );
        return;
      }
      next(err);
    });
  };
}

/**
 * A multer storage engine that keeps uploaded files in a media store, as they
 * arrive, without holding them in memory. A file cut short, by the size limit
 * or by the client going away, replaces nothing.
 * @param store the store
 * @param nameOf the name to keep a request's file under
 * @returns the storage engine
 */
export function mediaStorage(
  store: MediaStore,
  nameOf: (req: Request) => string
): multer.StorageEngine {
  return {
    _handleFile(req, file, cb) {
      let name: string;
      try {
        name = nameOf(req);
      } catch (err) {
        cb(toError(err));
        return;
      }
      // At the limit, busboy ends the file early rather than failing it: the
      // body is failed instead, so the store keeps nothing. The file stream
      // itself is drained, not destroyed: multer takes a destroyed one as a
      // failed write, and then answers without waiting for the store.
      const body = new PassThrough();
      file.stream.once("limit", () => {
        file.stream.unpipe(body);
        file.stream.resume();
        body.destroy(
          new UploadError(
            Problems.uploadTooLarge,
            "The uploaded file is too large"
          )
        );
      });
      file.stream.once("error", (err) => body.destroy(err));
      file.stream.pipe(body);
      store.put(name, body).then(
        () => cb(null, { filename: name }),
        (err: unknown) => cb(toError(err))
      );
    },
    _removeFile(req, file, cb) {
      store.remove(file.filename).then(
        () => cb(null),
        (err: unknown) => cb(toError(err))
      );
    },
  };
}

/**
 * Stores a puzzle media file sent in the "binary" field in the media store,
 * named after the puzzle, with a random part (see unguessable). The
 * "puzzleName" and "fileExtension" fields must come before the file; they
 * are checked before anything is written.
 */
export const uploadPuzzleMedia = reportUploadErrors(
  multer({
    storage: mediaStorage(mediaStore, (req) =>
      unguessable(
        getPuzzleMediaFileName(req.body.puzzleName, req.body.fileExtension)
      )
    ),
    limits: { fileSize: MAXIMUM_PUZZLE_MEDIA_BYTES, files: 1 },
    fileFilter: (req, file, cb) => {
      try {
        getPuzzleMediaFileName(req.body.puzzleName, req.body.fileExtension);
        cb(null, true);
      } catch (err) {
        cb(toError(err));
      }
    },
  }).single("binary")
);

/**
 * Keeps a scanned activation image sent in the "image" field in memory, for
 * the QR code reader.
 */
export const uploadActivationImage = reportUploadErrors(
  multer({
    limits: { fileSize: MAXIMUM_ACTIVATION_IMAGE_BYTES, files: 1 },
  }).single("image")
);

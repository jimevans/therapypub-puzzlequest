// Where uploaded puzzle media is kept, and how browsers and apps get it.
//
// A puzzle shows its media by a path on this site, such as
// /puzzleData/riddle.png, kept as the puzzle's text. The path stays the same
// wherever the file is kept: the store behind it answers requests for it,
// by sending the file or by redirecting to where it is. So moving media from
// one store to another changes settings and copies files, but no puzzle.
import type { Readable } from "node:stream";
import type { RequestHandler } from "express";

/** The path on this site that media is served from. */
export const MEDIA_ROUTE = "/puzzleData";

/**
 * The content type of each kind of media file, by its extension: the kinds
 * puzzles can show, in the order the API lists them. SVG is deliberately
 * absent: SVG images can contain scripts, which would run as part of this
 * site.
 */
export const MEDIA_CONTENT_TYPES: Readonly<Record<string, string>> = {
  // Images
  avif: "image/avif",
  bmp: "image/bmp",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  // Audio
  aac: "audio/aac",
  flac: "audio/flac",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  oga: "audio/ogg",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  // Video
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  mp4: "video/mp4",
  ogv: "video/ogg",
  webm: "video/webm",
};

/**
 * The content type a media file is served with.
 * @param name the file's name
 * @returns its content type, by its extension; application/octet-stream for
 *  any other kind of file, as an old backup might hold
 */
export function contentTypeOf(name: string): string {
  const extension = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase();
  // Own keys only: "constructor" is no kind of media.
  return extension !== undefined &&
    Object.hasOwn(MEDIA_CONTENT_TYPES, extension)
    ? MEDIA_CONTENT_TYPES[extension]!
    : "application/octet-stream";
}

/** A file in a media store. */
export interface MediaFile {
  /** Its name in the store, such as riddle.png or audio/clue.mp3. */
  name: string;
  /** Its size, in bytes. */
  bytes: number;
}

/**
 * Somewhere media files are kept. Names are relative paths, with forward
 * slashes; a store refuses one that would lead out of it.
 */
export interface MediaStore {
  /** Where the files are, for messages, such as a folder's path. */
  readonly location: string;

  /**
   * Keeps a file, replacing any of the same name. The file is replaced only
   * once all of it is kept: if the body fails, the old file stays.
   * @param name the file's name
   * @param body the file's bytes
   */
  put(name: string, body: Readable | Uint8Array): Promise<void>;

  /**
   * Reads a file.
   * @param name the file's name
   * @returns its bytes
   * @throws if there's no such file
   */
  read(name: string): Promise<Readable>;

  /**
   * Lists the files.
   * @returns each file, sorted by name
   */
  list(): Promise<MediaFile[]>;

  /**
   * Removes a file, if it's there.
   * @param name the file's name
   */
  remove(name: string): Promise<void>;

  /** Removes every file. */
  removeAll(): Promise<void>;

  /**
   * Answers requests for files under MEDIA_ROUTE, with the path after it
   * naming the file.
   */
  readonly serve: RequestHandler;
}

/**
 * The path a puzzle shows a media file by.
 * @param name the file's name in the store
 * @returns its path on this site
 */
export function mediaPathOf(name: string): string {
  return `${MEDIA_ROUTE}/${name}`;
}

/**
 * The name in the store of a media file a puzzle shows.
 * @param mediaPath the file's path on this site, as a puzzle's text
 * @returns its name, or undefined if the path isn't one of the store's
 */
export function mediaNameOf(mediaPath: string): string | undefined {
  const prefix = `${MEDIA_ROUTE}/`;
  return mediaPath.startsWith(prefix) && mediaPath.length > prefix.length
    ? mediaPath.slice(prefix.length)
    : undefined;
}

/**
 * Reads all of a media file into memory: only for files known to be small,
 * such as an image to print.
 * @param store the store
 * @param name the file's name
 * @returns its bytes
 */
export async function readAll(
  store: MediaStore,
  name: string
): Promise<Buffer> {
  const chunks = (await (await store.read(name)).toArray()) as Buffer[];
  return Buffer.concat(chunks);
}

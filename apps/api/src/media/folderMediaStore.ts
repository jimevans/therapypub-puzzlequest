// Media kept in a folder on this server, as it always has been.
import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import express from "express";
import type { MediaFile, MediaStore } from "./mediaStore.js";

/**
 * Files being written start with this, until they're whole. Like any name
 * starting with a dot, they aren't served, and aren't listed.
 */
const PARTIAL_PREFIX = ".partial-";

/** A media store that's a folder on this server. */
export class FolderMediaStore implements MediaStore {
  readonly location: string;
  readonly serve: express.RequestHandler;

  /**
   * @param folder the folder; it's made when a file is first kept
   */
  constructor(folder: string) {
    this.location = path.resolve(folder);
    this.serve = express.static(this.location);
  }

  /**
   * Finds where a file is.
   * @param name the file's name
   * @returns its path
   * @throws if the name leads out of the folder
   */
  private pathOf(name: string): string {
    const file = path.resolve(this.location, name);
    if (!file.startsWith(this.location + path.sep)) {
      throw new Error(`The media file name ${name} leads out of its folder`);
    }
    return file;
  }

  async put(name: string, body: Readable | Uint8Array): Promise<void> {
    const file = this.pathOf(name);
    const folder = path.dirname(file);
    await mkdir(folder, { recursive: true });
    // Written beside it, then renamed over it, so a file cut short never
    // replaces a whole one.
    const partial = path.join(folder, `${PARTIAL_PREFIX}${randomUUID()}`);
    // Opened before writing, so that the file exists before anything can
    // fail, and the clean-up below can't run before it's made.
    const handle = await open(partial, "wx");
    try {
      await pipeline(
        body instanceof Uint8Array ? Readable.from([body]) : body,
        handle.createWriteStream()
      );
      await rename(partial, file);
    } catch (err) {
      await rm(partial, { force: true });
      throw err;
    }
  }

  async read(name: string): Promise<Readable> {
    // Opened first, so a missing file is an error here, not in the stream.
    const handle = await open(this.pathOf(name));
    return handle.createReadStream();
  }

  async list(): Promise<MediaFile[]> {
    let entries;
    try {
      entries = await readdir(this.location, {
        recursive: true,
        withFileTypes: true,
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw err;
    }
    // Links are left out, so nothing leads out of the folder.
    const files = entries.filter(
      (entry) => entry.isFile() && !entry.name.startsWith(PARTIAL_PREFIX)
    );
    const listed = await Promise.all(
      files.map(async (entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return {
          name: path
            .relative(this.location, file)
            .split(path.sep)
            .join(path.posix.sep),
          bytes: (await stat(file)).size,
        };
      })
    );
    return listed.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    );
  }

  async remove(name: string): Promise<void> {
    await rm(this.pathOf(name), { force: true });
  }

  async removeAll(): Promise<void> {
    await rm(this.location, { recursive: true, force: true });
    await mkdir(this.location, { recursive: true });
  }
}

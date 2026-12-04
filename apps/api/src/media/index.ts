// The media store the server uses. This is the one place that chooses it.
import { mkdirSync } from "node:fs";
import { puzzleDataDirectory } from "../paths.js";
import { FolderMediaStore } from "./folderMediaStore.js";
import type { MediaStore } from "./mediaStore.js";

export * from "./mediaStore.js";
export { FolderMediaStore } from "./folderMediaStore.js";

/**
 * Makes the media store the settings ask for.
 * @returns the store
 */
export function createMediaStore(): MediaStore {
  // Made at once, as it always has been, so it's there to look in before
  // the first upload.
  mkdirSync(puzzleDataDirectory, { recursive: true });
  return new FolderMediaStore(puzzleDataDirectory);
}

/** The server's media store. */
export const mediaStore: MediaStore = createMediaStore();

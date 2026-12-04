// The media store the server uses. This is the one place that chooses it.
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
  return new FolderMediaStore(puzzleDataDirectory);
}

/** The server's media store. */
export const mediaStore: MediaStore = createMediaStore();

// The media store the server uses. This is the one place that chooses it.
import { mkdirSync } from "node:fs";
import { type Config, config } from "../config.js";
import { puzzleDataDirectory } from "../paths.js";
import { FolderMediaStore } from "./folderMediaStore.js";
import type { MediaStore } from "./mediaStore.js";
import { S3MediaStore } from "./s3MediaStore.js";

export * from "./mediaStore.js";
export { FolderMediaStore } from "./folderMediaStore.js";
export { S3MediaStore, type S3MediaStoreOptions } from "./s3MediaStore.js";

/**
 * Makes the media store the settings ask for: a bucket, if one is set (the
 * settings' validation makes sure the rest of what it needs is too), or else
 * the folder on this server.
 * @param settings the settings
 * @returns the store
 */
export function createMediaStore(settings: Config = config): MediaStore {
  if (settings.PQ_MEDIA_S3_BUCKET) {
    return new S3MediaStore({
      bucket: settings.PQ_MEDIA_S3_BUCKET,
      region: settings.PQ_MEDIA_S3_REGION!,
      endpoint: settings.PQ_MEDIA_S3_ENDPOINT,
      accessKeyId: settings.PQ_MEDIA_S3_ACCESS_KEY_ID!,
      secretAccessKey: settings.PQ_MEDIA_S3_SECRET_ACCESS_KEY!,
      prefix: settings.PQ_MEDIA_S3_PREFIX,
      publicUrl: settings.PQ_MEDIA_PUBLIC_URL!,
    });
  }
  // Made at once, as it always has been, so it's there to look in before
  // the first upload.
  mkdirSync(puzzleDataDirectory, { recursive: true });
  return new FolderMediaStore(puzzleDataDirectory);
}

/** The server's media store. */
export const mediaStore: MediaStore = createMediaStore();

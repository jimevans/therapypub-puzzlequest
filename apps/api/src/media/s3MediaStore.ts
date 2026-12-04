// Media kept in a bucket of an S3-compatible service: Amazon S3, Cloudflare
// R2, Backblaze B2, Google Cloud Storage and others. The bucket's files are
// read by the public at their own address; this server only redirects there.
import type { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
  paginateListObjectsV2,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import type { RequestHandler } from "express";
import {
  type MediaFile,
  type MediaStore,
  contentTypeOf,
} from "./mediaStore.js";

/**
 * How long browsers and caches may keep a file, or a redirect to it, without
 * asking again. A file can be replaced under the same name, so they always
 * ask; an unchanged file is then answered "not modified", by its ETag.
 */
const CACHE_CONTROL = "no-cache";

/** How many files removeAll removes at a time. */
const REMOVALS_AT_ONCE = 10;

/** What an S3 media store needs. */
export interface S3MediaStoreOptions {
  bucket: string;
  region: string;
  /** The service's address; unset for Amazon S3. */
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** A folder in the bucket for the files; unset for its top. */
  prefix?: string;
  /** Where the public reads the bucket's files, without a slash at its end. */
  publicUrl: string;
}

/**
 * Checks a file's name can be a key in the store: a relative path, with no
 * empty, "." or ".." parts, which other stores would read as folders.
 * @param name the file's name
 * @returns the name
 * @throws if it can't
 */
function checkedName(name: string): string {
  const parts = name.split("/");
  if (
    name.includes("\\") ||
    parts.some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new Error(`The media file name ${name} leads out of its bucket`);
  }
  return name;
}

/** A media store that's a bucket in an S3-compatible service. */
export class S3MediaStore implements MediaStore {
  readonly location: string;
  readonly serve: RequestHandler;
  private readonly client: S3Client;
  private readonly bucket: string;
  /** What each key starts with: the prefix and a slash, or nothing. */
  private readonly keyStart: string;

  /**
   * @param options what it needs
   */
  constructor(options: S3MediaStoreOptions) {
    this.bucket = options.bucket;
    this.keyStart = options.prefix ? `${options.prefix}/` : "";
    this.location = `s3://${options.bucket}/${this.keyStart}`;
    this.client = new S3Client({
      region: options.region,
      endpoint: options.endpoint,
      // Other services name the bucket in the path, not the host name.
      forcePathStyle: options.endpoint !== undefined,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
      // Checksums only where S3 requires them: other services refuse the
      // newer kinds the SDK would otherwise add.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
    this.serve = this.redirect(options.publicUrl);
  }

  /**
   * Finds a file's key in the bucket.
   * @param name the file's name
   * @returns its key
   */
  private keyOf(name: string): string {
    return this.keyStart + checkedName(name);
  }

  /**
   * Redirects requests for files to their public addresses.
   * @param publicUrl where the public reads the bucket's files
   * @returns the request handler
   */
  private redirect(publicUrl: string): RequestHandler {
    return (req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        next();
        return;
      }
      let key: string;
      try {
        key = this.keyOf(decodeURIComponent(req.path.slice(1)));
      } catch {
        // A malformed or unacceptable name: not found, as for a folder.
        next();
        return;
      }
      const address = key.split("/").map(encodeURIComponent).join("/");
      res.set("Cache-Control", CACHE_CONTROL);
      res.redirect(302, `${publicUrl}/${address}`);
    };
  }

  async put(name: string, body: Readable | Uint8Array): Promise<void> {
    // A large file goes in parts, and becomes the bucket's file only once
    // every part is there; if the body fails, the parts are thrown away.
    await new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: this.keyOf(name),
        Body: body,
        ContentType: contentTypeOf(name),
        CacheControl: CACHE_CONTROL,
      },
    }).done();
  }

  async read(name: string): Promise<Readable> {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: this.keyOf(name) })
    );
    return response.Body as Readable;
  }

  async list(): Promise<MediaFile[]> {
    const files: MediaFile[] = [];
    const pages = paginateListObjectsV2(
      { client: this.client },
      { Bucket: this.bucket, Prefix: this.keyStart || undefined }
    );
    for await (const page of pages) {
      for (const { Key, Size } of page.Contents ?? []) {
        // Keys ending in a slash are folders some consoles make.
        if (Key !== undefined && !Key.endsWith("/")) {
          files.push({
            name: Key.slice(this.keyStart.length),
            bytes: Size ?? 0,
          });
        }
      }
    }
    return files.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    );
  }

  async remove(name: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: this.keyOf(name) })
    );
  }

  async removeAll(): Promise<void> {
    // One at a time, a few at once: not every service can delete many
    // files in one request, as Amazon S3 can.
    const files = await this.list();
    for (let start = 0; start < files.length; start += REMOVALS_AT_ONCE) {
      await Promise.all(
        files
          .slice(start, start + REMOVALS_AT_ONCE)
          .map((file) => this.remove(file.name))
      );
    }
  }
}

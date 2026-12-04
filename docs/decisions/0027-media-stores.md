# 0027. Puzzle media in a store: the server's folder, or an S3-compatible bucket

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Image, audio and video puzzles show a file an administrator uploads, up to
100 MB. The files were kept in `storage/puzzleData` on the server, and
served from `/puzzleData` with Express's static files. A puzzle's text is the
file's path on the site, such as `/puzzleData/riddle.png`, and the web app
and both phone apps load it from there.

The site's hosting is changing with the rename (see
[0026](0026-quest-offscreen.md)), and large files are better kept and
delivered elsewhere: object storage costs less than a web host's disk, and
its delivery doesn't load the server. Which service isn't settled, and the
present arrangement has to keep working until it is, and after, if moving
turns out not to be worth it.

## Decision

**Media goes through a `MediaStore`** ([apps/api/src/media](../../apps/api/src/media)):
keep a file, read one, list them, remove one or all, and answer requests for
them. Everything that touched the folder (uploads, serving, the run book's
pictures, backups and restores, the sample data) uses the store instead.
`createMediaStore` is the one place that chooses which: nothing else branches
on where media is kept.

**Two stores.** `FolderMediaStore` is the folder, as before, and is used
unless settings say otherwise. `S3MediaStore` is a bucket in any service with
the S3 API: Amazon S3, Cloudflare R2, Backblaze B2, Google Cloud Storage (with
an HMAC key) and others. The `PQ_MEDIA_*` settings choose it.

**Puzzles keep the site's path, and the store answers it.** The folder store
sends the file; the bucket store redirects (302) to `PQ_MEDIA_PUBLIC_URL`
and the file's key, where the bucket's public address or a CDN serves it.
So the database, the API, the web app and the phone apps don't change, and
moving media between stores is settings and copying files, not rewriting
puzzles. Signed, expiring addresses could later be given the same way, by
the redirect, without any client changing.

**Uploads stream to the store**, through a multer storage engine, and are
never held whole in memory, which the shared host would refuse for a 100 MB
film. A file replaces the one of the same name only once all of it is kept:
the folder store writes beside it and renames; the bucket store's upload
only completes once every part is there. So a replacement that's too large,
or cut short, keeps the puzzle's old file. (Before, it was lost.)

**Every file is sent with `Cache-Control: no-cache`**, as is the redirect:
replacing a file keeps its name, so browsers and CDNs ask again each time and
get "not modified" for an unchanged file, by its ETag.

**The Content Security Policy allows the bucket's public origin** for images
and media, when one is set.

## Consequences

- The bucket's public address must serve its files to anyone, as the
  folder's did: a file's name, which is its puzzle's, is all it takes. The
  access key needs to read, write, list and delete in the bucket, and no more.
- Showing a file from a bucket takes the redirect first, a short request to
  this server; the file itself comes from the bucket's address.
- Moving to a bucket copies no files by itself. Restoring a backup copies its
  media into whichever store is configured, which is one way to move them;
  copying the folder's files in the bucket service's own console is another.
- The bucket store's tests run against SeaweedFS, a free S3-compatible
  server: locally after `scripts/start-s3-test-server.sh`, and in CI on every
  push. Without it they're skipped.
- A new service without the S3 API, such as Azure Blob Storage, would be a
  third `MediaStore`, chosen in `createMediaStore`, and nothing else would
  change.

## Alternatives considered

- **Full URLs in puzzles, or in the API's responses.** Storing the bucket's
  address in each puzzle would mean rewriting puzzles to move; rewriting it
  in each response that carries a puzzle's text would spread the choice of
  store across the API. The redirect keeps it in one place.
- **A CDN in front of the server, with the files where they are.** It would
  speed delivery, but the files would still be kept, and uploaded, on the
  host; and Cloudflare's free plan refuses uploads over 100 MB, our limit.
- **A video streaming service** (Cloudflare Stream, Mux), for films that
  adapt to a weak connection. It needs different players in the web and
  phone apps; it could come later, as a store for films.
- **Uploading from the browser straight to the bucket**, with a signed
  address. It spares the server the upload's bytes, but needs a different
  upload in the web app for each store; uploads are rare, by administrators.
- **MinIO as the test server.** It stopped publishing free builds in 2025.

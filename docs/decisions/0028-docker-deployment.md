# 0028. The server runs in Docker on a VPS, from an image CI builds

- **Status:** accepted
- **Date:** 2026-12-04
- **Supersedes:** [0018](0018-deploy-by-building-on-the-host.md), once the
  site has moved

## Context

The site ran on shared cPanel hosting: each deploy copied the repository to
the host and built it there ([0018](0018-deploy-by-building-on-the-host.md)),
on a host that refuses threads and memory mid-build, behind cPanel's web
server and Passenger. Commands needed cPanel's Terminal or one-off cron jobs,
and settings lived on a cPanel page.

The site is moving to a virtual private server (VPS) of its own, with Docker.
MongoDB stays on Atlas. Puzzle media should be kept out of the app's
container, as a bucket would keep it, without paying for a storage service
while the product is in development (see
[0027](0027-media-stores.md)).

## Decision

**CI builds one image, and the server runs it.** The `Dockerfile` builds the
server and the web app, and keeps only the server's production packages,
running as an unprivileged user, with the commit stamped in. The "Image"
workflow builds and starts it on every pull request, and publishes it to
GitHub's container registry: `main` from the main branch, and `X.Y.Z` from
each release tag `vX.Y.Z`. The server pulls a version; it never builds.

**Three containers, with Docker Compose** (`deploy/compose.yaml`):

- **Caddy**, in front, owns ports 80 and 443: it gets and renews HTTPS
  certificates from Let's Encrypt, sends HTTP to HTTPS, and passes requests,
  websockets included, to the app. This is the part cPanel's web server
  played.
- **The app**, from the image, with its settings in `app.env` and its push
  notification key files mounted read-only. It keeps nothing on disk.
- **SeaweedFS**, an S3-compatible server, is the media bucket, through the
  S3 media store. Only the app's key can write; anyone can read a file,
  through Caddy's media address, which is what `PQ_MEDIA_PUBLIC_URL` names.
  When a paid bucket is worth it, the settings point there, the files are
  copied with the media command, and this container goes.

**Scripts for the server's owner** (`deploy/`): `setup.sh` once, making the
settings files and SeaweedFS's keys; `update.sh VERSION` to deploy, waiting
for the new container to be healthy; `backup.sh` from cron. Docker keeps
each container's log, in bounds.

## Consequences

- Deploying is choosing a version: what runs is what CI built and checked,
  and going back is running the previous version.
- The server's owner looks after the VPS itself: its updates, its firewall
  and SSH, and its disk, which now holds the media and backups.
- Backups copy media from SeaweedFS through the store, so a backup holds the
  database and the media, as before. They sit on the same server until
  copied off it.
- `.cpanel.yml`, `loader.cjs` and the cPanel instructions stay until the
  site has moved, then go.
- Dependabot updates the images: Node within its major version, Caddy and
  SeaweedFS.

## Alternatives considered

- **A managed container platform** (Fly.io, Render, Cloud Run): it would
  handle HTTPS and restarts, but containers keep no disk, so media would need
  a paid bucket now; and a VPS was already bought.
- **Building on the server**, as on cPanel: simpler CI, but every deploy
  would need the build tools and memory there, and what runs wouldn't be
  what CI tested.
- **nginx or Traefik in front**: nginx needs certbot and its renewals set up
  separately; Traefik's configuration is heavier for three containers.
  Caddy does certificates itself, in a few lines.
- **A Docker volume for media in the app's container**: simplest, but the
  container would hold data, and moving to a bucket later would mean
  changing how media is kept as well as where.
- **MongoDB in a container**: one more thing to back up, upgrade and watch;
  Atlas does that.

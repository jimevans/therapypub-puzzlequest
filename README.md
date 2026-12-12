# Quest Offscreen

The Quest Offscreen website: a React web app (`apps/web`) on
an Express + MongoDB API (`apps/api`, under `/api/v1`), with Twilio voice/SMS
integration.

To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md): how work is
organized, and the rules the code keeps. Why it's built the way it is, is in
[docs/decisions](docs/decisions/README.md).

## Requirements

- **Node.js 26.** Production runs Node 26 (the Dockerfile's image), so local
  development uses the same version. The version is pinned in `.nvmrc`.
- **MongoDB 4.4 or later.** The MongoDB driver used by Mongoose 9 can't
  connect to older servers. MongoDB Community 8.0 is used below. Production's
  database is on MongoDB Atlas, which shows its cluster's version: use the
  same major version.

## Local setup (macOS)

### 1. Install Node 26

Any version manager that reads `.nvmrc` works. With
[fnm](https://github.com/Schniz/fnm):

```bash
brew install fnm
echo 'eval "$(fnm env --use-on-cd --shell zsh)"' >> ~/.zshrc
exec zsh
```

Then, from the project directory:

```bash
fnm install    # reads .nvmrc
node -v        # v26.x
```

With `--use-on-cd`, fnm switches to Node 26 whenever you `cd` into the
project.

### 2. Install and start MongoDB

```bash
brew tap mongodb/brew
brew install mongodb-community@8.0 mongosh
brew services start mongodb-community@8.0
mongosh --eval 'db.runCommand({ ping: 1 })'
```

The ping should return `{ ok: 1 }`.

### 3. Install dependencies

```bash
npm ci
```

`bcrypt` is a native module, but ships prebuilt for macOS, Linux and
Windows, built against Node's stable interface (Node-API), so it works on
any Node version without compiling.

### 4. Configure

```bash
cp apps/api/.env.example apps/api/.env
```

The example values work for local development:

- `PQ_RUNTIME_ENVIRONMENT=development` allows sign-in cookies over plain HTTP.
- With `PQ_SMTP_HOST` empty, emails (such as password reset links) are printed
  to the console instead of being sent.
- The Twilio settings can stay empty unless you are testing calls or texts.
  Incoming calls and texts are accepted only with a valid Twilio signature,
  which needs `PQ_TWILIO_AUTH_TOKEN`, and a `PQ_BASE_URL` that matches the
  webhook URLs set in the Twilio console.
- The push notification settings (`PQ_APNS_*` for iPhones,
  `PQ_FCM_SERVICE_ACCOUNT_FILE` for Android phones) can stay empty. Without them,
  apps can still register their phones, and nothing is sent.

`apps/api/.env` is git-ignored. Every variable is documented in
[apps/api/.env.example](apps/api/.env.example). Environment variables take precedence
over values in `apps/api/.env`. The app checks its settings at startup
([apps/api/src/config.ts](apps/api/src/config.ts)). If any are missing or invalid, it exits
with a list of the problems.

### 5. Run

```bash
npm run dev    # runs the source; restarts when source files change
```

To work on the React app, run this in a second terminal too, and open <http://localhost:5173>. Vite shows changes as you save them, and sends the rest (the API, signing out, uploaded media, and the server's own static files) to the server on port 3000:

```bash
npm run dev:web
```

To run the compiled application the way production does:

```bash
npm run build  # compiles the server and builds the web app
npm start
```

Open <http://localhost:3000>. To fill your development database with sample
data (people of every role, a team, puzzles of every kind with their media,
and quests in every state), run:

```bash
npm run seed              # into an empty database
npm run seed -- --reset   # replacing what's there
```

It prints who's who; everyone's password is `questoffscreen sample`. It runs only
when `PQ_RUNTIME_ENVIRONMENT` is `development`, as `.env.example` sets it.

Or sign up at `/user/register`, and make yourself an administrator:

```bash
npm run build --workspace=@questoffscreen/api
node apps/api/dist/admin/cli.js promote YOUR_USER_NAME
```

### Debugging in VS Code

The launch configuration uses whichever `node` is on your `PATH`. Start VS
Code from a terminal in the project directory (`code .`) so that it uses
Node 26.

## Tests

```bash
npm test
```

The tests use [Vitest](https://vitest.dev). The integration tests run against
an in-memory MongoDB from `mongodb-memory-server`, so they don't need a local
database. The React app's tests use [Testing Library](https://testing-library.com/) with jsdom.
The tests of keeping puzzle media in a bucket also need an S3-compatible
server, and are skipped without one; see [Puzzle media](#puzzle-media).

### Browser tests

```sh
npm run test:e2e
```

These drive the main journeys through the real pages in Chrome and Firefox, with [WebdriverIO](https://webdriver.io/) over WebDriver BiDi: signing up, joining a team, playing a quest from the first call to the last puzzle with a spectator following along, authoring puzzles and quests, and resetting a password. They build the application and run it on an in-memory database, without reading `apps/api/.env`, so they can't send real email or text messages. Both browsers must be installed; WebdriverIO downloads the drivers. `E2E_BROWSER=chrome` or `E2E_BROWSER=firefox` runs just one. The camera is refused in those sessions, so they use the fall-back to typing a code; `e2e/camera-specs` runs in a separate Chrome session whose fake camera shows a QR code, to test scanning.

Chrome and Firefox run every spec with the service worker. In Firefox, `browser.url()` tries again once after the error "no request payload was received" (`e2e/wdio.conf.ts`): now and then, when navigations overlap, Firefox never reports that a navigation started, and WebdriverIO waits for that report. To run Firefox tests with a particular version, download it (`npx @puppeteer/browsers install firefox@159.0`) and set `E2E_FIREFOX_BINARY` to its program.

## Repository layout

This is an [npm workspaces](https://docs.npmjs.com/cli/using-npm/workspaces) monorepo with one lockfile. Run `npm ci` and the `npm run` commands from the repository's root.

- `apps/api`: the server, with the v1 API, the static policy pages, and its tests. It serves the React website for every page.
- `apps/web`: the React website. It uses only the public API. The server serves its built files, and lists its pages in [apps/api/src/routes/web.ts](apps/api/src/routes/web.ts).
  - `src/app`: the router and what wraps every page. Adding a page means adding it here and to the server's list.
  - `src/ui`: the shared components, built on [React Aria Components](https://react-spectrum.adobe.com/react-aria/) for accessibility.
  - `src/screens`: the screens, by area.
  - `src/styles`: the design's tokens in `tokens.css`. Components use the meanings there, such as `--accent`, never raw colors, and style themselves with CSS Modules.
  - What every page downloads first, and each screen on top of that, has a budget in `apps/web/.size-limit.mjs`, which CI checks after building (`npm run size --workspace=@questoffscreen/web`). The files a screen loads come from the build's manifest, so adding a screen means adding only its source file and limit. Importing a large library from `src/app` or `src/ui/PageShell.tsx` adds to it for every page.
- The API's reference is at `/api/v1/docs` (Swagger UI, from the description at `/api/v1/openapi.json`), on any running copy of the site.
- `packages/api-client`: a typed client of the API, and `followQuest`, which follows a quest's live updates and reconnects by itself, generated from the API's OpenAPI description. After changing a route, run `npm run generate:api` and commit the result; CI fails if the generated files don't match the routes. The generator asks for TypeScript 5, but runs correctly on the project's TypeScript 6, which an `overrides` entry in the root `package.json` allows.
- `e2e`: the browser tests, which exercise the whole product.
- `storage`: uploaded puzzle media in development, when it isn't kept in a bucket; not committed.

## Linting and formatting

```bash
npm run lint           # ESLint
npm run format         # rewrite files with Prettier
npm run format:check   # report files that Prettier would change
```

ESLint is configured in [eslint.config.js](eslint.config.js). Prettier takes
indentation and line endings from [.editorconfig](.editorconfig), and its
other settings are in [.prettierrc.json](.prettierrc.json).

## TypeScript and the build

```bash
npm run typecheck  # type-check without emitting anything
npm run build      # compile apps/api/src/ to apps/api/dist/, and build apps/web/ to apps/web/dist/
```

The server code is TypeScript. Production runs the compiled JavaScript in
`apps/api/dist/`, built with `tsc` ([tsconfig.build.json](apps/api/tsconfig.build.json)); `dist/`
is not committed. Imports name the compiled file, so a module imports
`./config.js` even though the source is `config.ts`. The type-checking settings
are in [tsconfig.base.json](tsconfig.base.json).

Shared types live in [apps/api/src/types.ts](apps/api/src/types.ts), and the properties that
middleware adds to Express requests are declared in
[apps/api/src/express.d.ts](apps/api/src/express.d.ts).

Two versions of TypeScript are installed:

- **TypeScript 7** (the package `typescript-native`) type-checks and builds.
  The `typecheck` and `build` scripts call it directly.
- **TypeScript 6** (the package `typescript`) is there for typescript-eslint,
  which lints the `.ts` files but doesn't support TypeScript 7 yet. Because
  it's installed under the usual name, `npx tsc` runs TypeScript 6; use the npm
  scripts instead.

During development, `npm run dev` and the VS Code launch configuration run the
source with [tsx](https://tsx.is), which handles the mix of `.ts` and `.js`
files without a build.

The static files stay in `apps/api/src/public/` and are not copied into
`apps/api/dist/`. Uploaded puzzle media is kept in a bucket when the
`PQ_MEDIA_S3_*` settings are set, as in production, and otherwise in
`storage/puzzleData`, outside the code and not committed (see
[Puzzle media](#puzzle-media)).
The application finds all of these through
[apps/api/src/paths.ts](apps/api/src/paths.ts), so it works the same whether it
runs from `src/` or `dist/`.

The tests are type-checked with the code. The browser script in
`apps/api/src/public/script` isn't; ESLint checks it with the browser's
globals.

## Deployment

The site runs on its own server (a VPS) with Docker: Caddy in front for
HTTPS, the app from an image CI builds, and SeaweedFS holding puzzle media as
an S3-compatible bucket. MongoDB is on Atlas. Why, and the alternatives, are
in [decision 0028](docs/decisions/0028-docker-deployment.md). The files are in
[deploy/](deploy): [compose.yaml](deploy/compose.yaml),
[Caddyfile](deploy/Caddyfile), and three scripts. The commands below run on
the server, in `/opt/questoffscreen/deploy`, as root (or with `sudo`).

The "Image" workflow publishes the image to
`ghcr.io/jimevans/therapypub-puzzlequest`: tagged `main` from the main
branch, and `X.Y.Z` (and `X.Y`) from each release tag `vX.Y.Z`. The package
must be public (on GitHub, **Packages**, the package's **Package settings**,
**Change visibility**), so the server can pull it without signing in.

### Setting up a server

Once, on a new server:

1. Check Docker and its Compose plugin are there (`docker compose version`),
   and that nothing else is using ports 80 and 443
   (`ss -ltnp | grep -E ':(80|443) '` shows nothing). Let only SSH, 80 and
   443 in through the firewall.
2. Get the deployment files, and set them up:

   ```sh
   git clone https://github.com/jimevans/therapypub-puzzlequest.git /opt/questoffscreen
   cd /opt/questoffscreen/deploy
   ./setup.sh
   ```

   It makes `.env` (the version and host names), `app.env` (the app's
   settings), `seaweedfs.json` (the media bucket's keys, also written into
   `app.env`), and the `media`, `keys` and `backups` folders. None of them is
   committed.

3. Fill in `.env`: `SITE_HOSTS`, the host names the site answers, and
   `MEDIA_HOST`, the one media is read from. Each needs a DNS A record
   pointing at the server before Caddy can get its certificate.
4. Fill in `app.env`. What each setting does is in
   [apps/api/.env.example](apps/api/.env.example). In Atlas, under
   **Network Access**, add the server's IP address.
5. Add the push notification key files (see "Push notification keys").
6. Start it: `./update.sh VERSION`, with the newest release's version. It
   waits until the app is healthy.
7. Add the daily backup (see "Backups").

To move media from another store into the bucket, copy its files to the
server and import them, then check with `list`:

```sh
docker compose run --rm --no-deps -v /path/to/puzzleData:/import:ro app node apps/api/dist/media/cli.js import /import
```

### Updating

```sh
cd /opt/questoffscreen/deploy
./update.sh 1.5.0
```

It records the version in `.env`, downloads that image, replaces the app's
container, and waits until it's healthy, or shows its log. To go back, run
it with the previous version. When a release changes the files in
`deploy/`, its notes say so: run `git pull` first, then `./update.sh`.

To try a version on test host names first, set up a second copy with a copy
of the database, so two servers never write to the same one: restore a
backup into a new Atlas database, and name that database in its `app.env`.
The browser tests start a server of their own, so they can't be pointed at
it: try it by hand (sign in, open a puzzle with media, upload a file, and
play a puzzle through).

### The site's address

Everything is at **play.questoffscreen.com** (`PQ_BASE_URL`): the website,
the API the iPhone and Android apps call, and Twilio's webhooks, set in the
Twilio console. Emailed links point there, and only its pages may send
changes with a sign-in cookie. questoffscreen.com itself is the marketing and
sales site, and thepuzzlequest.com is for email only
([decision 0029](docs/decisions/0029-one-address.md)). Media is read from
`MEDIA_HOST`, media.questoffscreen.com. Changing it is safe at any time: the
database keeps only `/puzzleData/…` paths.

### The log

The server logs one JSON object per line on standard error, which Docker
keeps, five files of 10 MB for each container. To follow it:

```sh
docker compose logs -f app
```

`caddy` and `seaweedfs` have logs of their own. Each request's entries share
a `reqId`, which is also the `X-Request-Id` header, and the reference a
server error shows people. Passwords, tokens, email addresses, phone numbers
and query strings are kept out. Security events have an `event` field:
`sign-in-failed`, `forbidden`, `rate-limited`, `cross-site-request-refused`
and `webhook-refused`. `PQ_LOG_LEVEL` sets the least severe entries kept
(default `info`).

`/healthz` answers 200 while the server can reach its database, and 503 when
it can't. Docker checks it, and `docker compose ps` shows the result.

### Running commands on the site

Some jobs are commands: making an administrator, listing media, and checking
or restoring a backup. They run in a one-off container of the app, with its
settings, beside the running one:

```sh
docker compose run --rm --no-deps app node apps/api/dist/media/cli.js list
```

### Making an administrator

A new site has no administrator: signing up makes a player, however early.
Sign up on the site, then run `promote` with your user name:

```sh
docker compose run --rm --no-deps app node apps/api/dist/admin/cli.js promote USER_NAME
```

It signs that user out, so their next sign-in has the new role. After that,
administrators can make others administrators by editing their profiles.

### Unused accounts

Anyone may sign up, so a script could make accounts by the thousand. Sign-ups
are limited: 20 an hour from one network address, and `PQ_SIGN_UPS_PER_HOUR`
(200 unless set) from all of them together. So are verification emails, to
`PQ_VERIFICATION_EMAILS_PER_DAY` (80 unless set), kept below what the email
service allows, so that a flood of sign-ups can't stop other emails, such as
password reset links. Reaching either limit is logged as a warning
(`sign-ups-limited`, `verification-emails-limited`).

Accounts that are never used can also be removed. An account is unused if all
of these are true:

- it's a player's, not staff's or an administrator's;
- its email address isn't verified;
- it was made more than `PQ_UNUSED_ACCOUNT_DAYS` days ago (7 unless set);
- it isn't kept;
- it's in no team, and in no quest but its own copies of templates;
- it has done nothing in a quest, such as activating a stop or answering a
  challenge.

Its own copies of templates are removed with it. An account is kept if an
administrator made it or ticked **Keep this account** on its edit page, or if
its email address has ever been verified; the users list shows which are.
Accounts that must stay whatever happens, such as the app stores' reviewers',
should be kept.

To see which accounts are unused, without removing anything:

```sh
docker compose run --rm --no-deps app node apps/api/dist/admin/cli.js remove-unused-accounts --preview
```

Without `--preview`, it removes them. With `PQ_REMOVE_UNUSED_ACCOUNTS=true` in
`app.env`, the server removes them itself, an hour after it starts and then
once a day, logging each (`unused-account-removed`) and the totals
(`unused-accounts-removed`). A changed setting takes effect when the app
restarts: `docker compose up -d --force-recreate app`.

### Push notification keys

The server sends push notifications to the apps with Apple's and Firebase's
key files, which stay on the server and never go in the repository:

1. Copy the files into `keys`: the `.p8` key from the Apple Developer
   account, and the service account's JSON file from the Firebase console.
2. Give them to the app's user, and only it: `chown -R 1000:1000 keys` and
   `chmod 600 keys/*`.
3. In `app.env`, set `PQ_APNS_KEY_FILE` and `PQ_FCM_SERVICE_ACCOUNT_FILE` to
   `/run/keys/FILE`, where the app sees the folder, with Apple's other three
   settings (see [apps/api/.env.example](apps/api/.env.example)). Then
   restart the app: `docker compose up -d app`.

Apple's keys can be limited to one of its environments: **Production**, where
apps from the App Store and TestFlight register, or **Sandbox**, where apps
built and run from Xcode do. A key limited to one can't reach phones in the
other, and Apple refuses those notifications. With one key for each, set
`PQ_APNS_KEY_FILE` and `PQ_APNS_KEY_ID` to the Production key, and
`PQ_APNS_SANDBOX_KEY_FILE` and `PQ_APNS_SANDBOX_KEY_ID` to the Sandbox key;
each phone's notifications are signed with its environment's key. With one
key for both (not limited), leave the two sandbox settings empty.

The server checks the files when it starts. If one is missing or isn't the
right kind of key, it doesn't start, and the reason is at the end of the log.
Once started, its first line in the log, `starting`, says which platforms it
can send to (`pushNotifications`), and whether Apple's sandbox has a key of its
own (`iosSandboxKey`). Each time it sends, it logs `push
notifications sent`, with how many phones, on which of Apple's services
(`development` for an app built from Xcode, `production` from the App Store),
and how many Apple or Google accepted (`sent`), said were gone, or refused;
a refusal also logs Apple's or Google's reason, and for Apple, the environment.

### Backups

A backup holds what Git doesn't: the database and the uploaded media. The code
is rebuilt from the commit a backup records. Each backup is a folder in
`backups`, named by when it was made, holding every collection as
compressed Extended JSON (exact IDs and dates), a copy of the media from the
bucket, and a `manifest.json` of record counts and checksums. Sessions and
emailed links are left out, so after a restore everyone signs in again. The
newest 14 backups are kept, and the newest of each of the last 8 weeks. The
commands are in [apps/api/src/backup/cli.ts](apps/api/src/backup/cli.ts).

[backup.sh](deploy/backup.sh) makes one. It says nothing when it works. Run
it daily from root's crontab (`crontab -e`), keeping what it says if it
fails:

```sh
0 4 * * * /opt/questoffscreen/deploy/backup.sh >> /var/log/questoffscreen-backup.log 2>&1
```

So that a leaked backup credential can't change anything, give it a database
user of its own: in Atlas, under **Database Access**, add a user with the
built-in role **Only read any database**, and put its connection string, for
the site's database, in `backup.env` beside `backup.sh` (`chmod 600`):

```sh
PQ_MONGODB_URI=mongodb+srv://backup:PASSWORD@CLUSTER/DATABASE?retryWrites=true&w=majority
```

The backups are on the same server as the app, which protects against
mistakes, such as a bad migration or a wrong deletion, but not against losing
the server: copy one off now and then (`scp -r` or `rsync` to your computer).
To check a backup is whole (it writes "Whole: …", or what's wrong):

```sh
docker compose run --rm --no-deps -v "$PWD/backups:/backups" app node apps/api/dist/backup/cli.js verify /backups/NAME
```

**Restoring.** A restore replaces the database's collections and the media
with a backup's, rebuilds the indexes, and checks the result against the
manifest:

1. Check the backup, with `verify`.
2. Restore it, confirming the database's name, since it replaces what's
   there:

   ```sh
   docker compose run --rm --no-deps -v "$PWD/backups:/backups" app node apps/api/dist/backup/cli.js restore /backups/NAME --confirm DATABASE
   ```

3. The command says which commit made the backup. If the code has changed the
   data's shape since then, run that version, or run the later migrations on
   the restored data.
4. Restart the app: `docker compose restart app`.

**Practice.** To check a backup restores, without touching production,
restore a copy into a local database and folder:

```sh
npm run build --workspace=@questoffscreen/api
PQ_MONGODB_URI=mongodb://localhost:27017/puzzlequest-drill node apps/api/dist/backup/cli.js restore ~/Downloads/NAME --media /tmp/puzzlequest-drill-media
```

`--media FOLDER` always means a folder; without it, the commands use the
configured media store.

### Puzzle media

Uploaded pictures, recordings and films are kept in a media store: in
production, the SeaweedFS bucket, read through Caddy at `MEDIA_HOST`; in
development, without the `PQ_MEDIA_S3_*` settings, the `storage/puzzleData`
folder. Puzzles show them at `/puzzleData/NAME`, which, with a bucket,
redirects to its public address. Why, and how, is in
[decision 0027](docs/decisions/0027-media-stores.md).

Any S3-compatible service (Amazon S3, Cloudflare R2, Backblaze B2, Google
Cloud Storage and others) can take SeaweedFS's place: copy the files into its
bucket with the same names, set the `PQ_MEDIA_S3_*` settings in `app.env`
(`apps/api/.env.example` says what each is), point `MEDIA_HOST` at its public
address, and restart. The app's `starting` log line shows the bucket as
`media`.

The tests of keeping media in a bucket need an S3-compatible server. Locally,
install SeaweedFS (`brew install seaweedfs`), then:

```sh
apps/api/scripts/start-s3-test-server.sh
set -a; source apps/api/.s3-test-server/env; set +a
npm test --workspace=@questoffscreen/api
apps/api/scripts/stop-s3-test-server.sh
```

Without it, those tests are skipped. CI runs them on every push.

### The service worker

Built copies of the web app register a service worker (`/sw.js`, from
[apps/web/src/serviceWorker/sw.ts](apps/web/src/serviceWorker/sw.ts)), which
answers repeat visits from a copy of the app's page and built files kept in the
browser, so pages open at once. Each visit refreshes the copy, so a deployment
reaches a browser on its next page load after the one that fetched it. The API,
signing out, uploaded media, the server's own files, the emailed-link pages and
the administrators' screens always come from the server. Which requests it
answers is decided in
[apps/web/src/serviceWorker/routing.ts](apps/web/src/serviceWorker/routing.ts).

To turn it off for everyone, make `sw.ts` unregister itself and delete what it
kept, deploy, and leave that in place for a while, since browsers keep using an
installed worker until they fetch the new `sw.js`:

```ts
/// <reference lib="webworker" />
declare const self: ServiceWorkerGlobalScope;
self.addEventListener("install", () => void self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        await caches.delete(name);
      }
      await self.registration.unregister();
    })()
  );
});
```

Also remove `registerServiceWorker()` from
[apps/web/src/main.tsx](apps/web/src/main.tsx), so browsers don't install it again.

## Continuous integration

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on
every pull request and on every push to `main`:

- **Lint and test:** installs with `npm ci --engine-strict` on the Node
  version in `.nvmrc`, then runs `npm run lint`, `npm run typecheck`,
  `npm run build`, the web app's size budget, `npm run format:check`, and the tests, and checks that the API client's generated files match the routes; a separate job runs the browser tests. The strict engine check fails the build if any dependency no
  longer supports that Node version.
- **API compatibility:** on pull requests, compares the API's description
  (`packages/api-client/openapi.json`) with the base branch's, using
  [oasdiff](https://github.com/oasdiff/oasdiff), and fails on a breaking
  change to version 1 of the API, which the apps rely on.
- **Dependency audit:** fails on any advisory of moderate severity or higher
  in the production dependencies (`npm audit --omit=dev`). Advisories that
  affect only development tools, such as linters and test runners, are
  reported in the job's log but don't fail the build. To keep that report
  clear, the root `package.json` overrides `mocha`'s `glob` and `minimatch`,
  and `readdir-glob`'s `minimatch`, with versions free of their
  denial-of-service advisories (GHSA-qxr8-q827-836c, GHSA-g3hv-75wg-m249).
  The browser tests depend on them through WebdriverIO. Remove those
  overrides once `mocha` and `readdir-glob` accept `minimatch` 11.

The "Image" workflow ([.github/workflows/image.yml](.github/workflows/image.yml))
builds the server's container image on every pull request and starts it
with a database, checking it becomes healthy and serves the site; from
`main` and release tags it also publishes it (see "Deployment").

Dependabot ([.github/dependabot.yml](.github/dependabot.yml)) opens weekly
update PRs for npm packages, GitHub Actions, and the Docker images. Minor and patch npm updates
are grouped into one PR. Each major update gets its own PR.

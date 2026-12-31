# Changelog

What changes in Quest Offscreen (called PuzzleQuest until 1.4.0) that its players, staff, administrators, and app
developers would notice. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org). The API has its own version, in its
description at `/api/v1/openapi.json`.

## Unreleased

## 1.11.3 — 2026-12-31

### Running the site

- Email is sent with nodemailer 11, which refuses a malformed address
  instead of guessing at it. `PQ_EMAIL_FROM` must be a valid address, such
  as `Quest Offscreen <no-reply@example.com>`, or no email is sent: after
  updating, request a password reset to check that it arrives.
- Dependency updates, including mongoose 9.13.7 and version 6 of the
  Barlow fonts, which look the same.

## 1.11.2 — 2026-12-24

### Running the site

- Puzzle media's bucket server, SeaweedFS, is version 4.59 (in
  `deploy/compose.yaml`). Run `git pull` before `./update.sh`, so the
  server gets it.
- Dependency updates, including react-hook-form 7.94, which fixes a number
  of bugs in the web app's forms.

## 1.11.1 — 2026-12-17

### Running the site

- Puzzle media's bucket server, SeaweedFS, is version 4.57 (in
  `deploy/compose.yaml`). Run `git pull` before `./update.sh`, so the
  server gets it.
- The server reads a `.env` file with Node.js's own reader instead of the
  dotenv package. A `.env` file that's there but can't be read now stops the
  server at start-up, rather than being skipped. The Docker server, which
  has no such file, is unaffected.
- Dependency updates, including Vite 8.4.4, whose bundler now also builds
  the service worker.

## 1.11.0 — 2026-12-12

### Players

- Calling the quest number starts only quests set to start that way, so a
  call can no longer start a quest meant for another day.
- Texting the quest number starts them too: any text, from a player with
  such a quest waiting, starts it, and the reply says so. STOP, START and
  HELP still only change or explain texting.
  The privacy policy and terms say so.

### Administrators

- Each quest says how it starts, in the editor's new **How it starts**
  group: staff start it from the console (as new quests do), players start
  it by calling or texting the quest number, or, for a template, each copy starts as
  soon as a player gets it (what **Start each copy as soon as it's made**
  was). Staff can always start a quest from the console. A template's
  setting passes to its copies. The editor's settings are grouped into
  **Who plays it**, **How it starts** and **Who can follow it**.
- Quests made before this start by staff, except templates that started
  their copies at once, which still do. A quest that starts with a call
  must now be set to start by phone.

### The API

- API version 1.7.0: a quest has `startedBy`, `staff`, `phone` or (for a
  template) `copy`, for administrators, set with `POST /quests` and
  `PATCH /quests/{questName}`. `startCopies` still works: it reads as
  `startedBy` is `copy`.

## 1.10.1 — 2026-12-12

### Players

- The privacy policy says players must be 13 or over, as the terms do, with
  a parent's or guardian's permission under 18; how calls to the quest
  number and texted answers are used; and that an account never used is
  deleted. The terms describe the app and play.questoffscreen.com, and say
  more about the text messages: what they are, how often, HELP, STOP and
  START.

### Administrators

- A user's page, editing it, and making a new user have the administrators'
  bar across the top, back to the lists, as quests, puzzles and teams do.

## 1.10.0 — 2026-12-12

### Players

- A player's account that's never used is removed, if the site has turned
  this on: one whose email address isn't verified 7 days after signing up,
  in no team, in no quest but its own copies of templates, and having done
  nothing in a quest. Verifying your address keeps your account for good.
- Sign-ups are limited from every network address together, as well as
  from each: 200 an hour unless the site sets another number.
- Verification emails are limited to 80 a day unless the site sets another
  number, so that a flood of sign-ups can't use up the email service and
  stop password reset links. Signing up still works when they run out, and
  the email can be sent again the next day.

### Administrators

- A user's page says whether the account is kept, never to be removed as
  unused, and the users list has a Kept column. **Keep this account** on the
  edit page changes it. Accounts administrators make are kept, and so are
  those whose email address has been verified.
- `remove-unused-accounts --preview` lists the unused accounts, and why;
  without `--preview`, it removes them. With `PQ_REMOVE_UNUSED_ACCOUNTS=true`,
  the server does it once a day. See the README's "Unused accounts".
- Reaching the limit on sign-ups or on verification emails is logged as a
  warning.

### The API

- API version 1.6.0: a user has `keep`, shown only to administrators, who
  can change it with `PATCH /users/{userName}`. A sign-up can be refused
  with `/problems/too-many-requests` when too many people are signing up,
  and asking for a verification email when the day's have run out.

## 1.9.2 — 2026-12-09

### Players

- Reading a scanned QR code on the server no longer holds up everyone
  else's requests while it works, and frames bigger than 1280 by 720 pixels
  are refused. The website and apps read QR codes themselves, so players
  won't notice.
- Changing your own email address needs your current password, so someone
  using a phone or computer you left signed in can't move your account to
  their address. The old address is emailed when it changes.
- Signing up is limited to 20 accounts an hour from one network address,
  plenty for a group at a venue; administrators creating users aren't
  limited.
- Answers to puzzles and challenges match their keywords as whole words:
  "start" no longer counts as "art", nor "bored" as "red". Spacing and
  punctuation still don't matter, so "new york", "NewYork" and "New-York"
  are all "New York".
- An answer may be at most 20 letters longer than its keywords, so "I think
  the answer is red" is right, but listing many answers at once isn't.
- Texting STOP (or UNSUBSCRIBE, CANCEL, END, QUIT) turns off a player's
  texts, as unchecking the box on their profile does, and START turns them
  back on. These words are no longer taken as answers to a challenge; YES
  still is.
- A texted answer that can't be checked, because of a problem on the
  server, gets a reply asking the player to try again, instead of none.
- A texted answer to a challenge a teammate has just answered is told so,
  instead of that it's wrong.
- Texts, and the consent to them on the profile, now come from "Quest
  Offscreen by The PuzzleQuest Game".

### Staff and administrators

- A puzzle's uploaded image, audio or video file gets a name with a random
  part, so players can't guess its address and see a stop's file before
  reaching it. A puzzle's old file is removed once the puzzle shows a new
  one, or when the puzzle is deleted, unless another puzzle shows it.
- Skipping the last stop of a paused quest ends the pause as it completes
  the quest, so a finished quest no longer shows as paused.
- Texting a quest's players no longer waits 5 seconds per player: Twilio
  queues the texts and sends them as fast as the carriers allow.
- One text that can't be sent no longer stops the rest; the console says how
  many couldn't be sent. A player who has texted STOP isn't counted as a
  failure, and their profile is changed to no longer accept texts.
- The server logs each texted answer (right, wrong, already answered, or
  none waiting), and each text that couldn't be sent, by Twilio's error
  code. Players' numbers aren't logged.

## 1.9.1 — 2026-12-09

### Players

- Calling the puzzle master starts a player's waiting quests before telling
  them so: they've started by the time the call ends. If none could start,
  the caller is asked to try again or contact an administrator, instead of
  being told it started (or hearing Twilio's own error message).
- A caller who hides their number hears that they have, as Twilio now sends
  "anonymous" (or a placeholder number) for them, rather than having the
  call rejected.

### Administrators

- The server logs each call to the puzzle master (how many quests it started
  and how many couldn't), and each quest a call couldn't start, with why.
  Callers' numbers aren't logged.

## 1.9.0 — 2026-12-09

### Players

- A new player gets their own copy of every template for new players when
  they sign up, on the website or in either app, started at once if the
  template says so. The apps need no update for it.
- Signing up with capitals in the user name no longer fails after making the
  account; the name is kept in lower case, as before.
- User names and email addresses don't depend on case anywhere: they're kept
  in lower case however they're written, and found in any case, so a player
  reaches their own account at `/users/NewComer` as at `/users/newcomer`.

### Administrators

- A quest can be a template: no one plays it, and players get their own
  copies of it. The quest editor's "Template" setting (for a new quest, or one
  no one plays) hides its teams and players, and asks whether each copy starts
  as soon as it's made, and whether every new player gets one. A template's
  page shows its stops and those settings, with its run book, QR cards, and
  "Copy for other players"; it can't be started, run, followed or messaged.
- Staff's view of a quest reads each stop's name, code and hint count once,
  from the quest's stops.
- A template's page can give players their own copies: choose the players,
  and each gets a copy with the template's stops and codes, which only they
  play, started at once if the template says so. A player who already has a
  copy keeps it, and the page says so.
- The quest list shows templates in a section of their own, with how many
  copies each has. Players' copies are left out of the list unless "Show
  players' copies of templates" is checked; each says which template it's a
  copy of.

### The API

- API version 1.5.0. A quest's definition is described apart from its
  entries (decision 0031): the administrator's view has `stops` (each stop's
  puzzle, code, card word, `activatesItself`, solution and every hint) and
  `template`, with `startCopies` and `forNewPlayers` on templates; the staff
  view has `stops` (puzzle, code, `activatesItself`, hint count).
- Entries carry progress only, and what the entry has earned. In the
  administrator's view, an entry's stops no longer have `activationCode`,
  `cardWord` or `activatesItself`, and their hints and solution are those the
  entry has earned, as players already saw; in the staff view, an entry's
  stops no longer have `activationCode`, `displayName` or `hintCount`. This
  is version 1's one exception to only growing, made before any public
  client; the player's view, which the apps use, is unchanged.
- `POST /quests` and `PATCH /quests/{questName}` take `template`,
  `startCopies` and `forNewPlayers`. A template has no entrants; any other
  quest needs at least one. Starting, resetting, pausing, resuming or
  texting a template is a `wrong-state` problem; its staff view, spectator
  view and share links are `not-found`, and staff's list leaves it out.
  Copying a template makes an ordinary quest for the entrants given.
- `POST /quests/{questName}/assignments` gives players (by user name) their
  own copies of a template, named `<template>-<user name>`, answering which
  got copies (`given`) and which already had one (`alreadyHad`). A copy's
  administrator view has `fromTemplate`, the template's name (`null` on
  other quests).
- `POST /users` gives a new player a copy of every template with
  `forNewPlayers`. A copy that can't be made is logged, and the sign-up still
  succeeds. A user name with capitals is answered as kept, in lower case,
  rather than `not-found`.
- User names and email addresses are matched in any case wherever the API
  takes them (paths, entrants, players given copies, sign-in), and answered
  in lower case, as they're kept.

## 1.8.0 — 2026-12-08

### Players

- Signing in takes an email address as well as a user name. The website's
  field says "User name or email"; the apps take either already, under their
  old label, until their next update.
- A new user name can't contain "@", so it can't be taken for an email
  address.
- A stop can start without a code: the players go straight from the stop
  before to its puzzle. Clocks and standings count it as any other stop. The
  apps need no update for it.

### Administrators

- Each stop in the quest editor can be set to "Starts without a code". Such
  a stop has no card word, the console shows it as having no code and offers
  no QR code for it, and the QR cards leave it out. A quest whose every stop
  starts without a code has no cards to print.
- The buttons in the lists of quests, puzzles, users and teams have their
  text in the middle again, not at the top.

### The API

- API version 1.4.0: `POST /sessions` takes the account's user name or email
  address in `userName`. Text with "@" is taken as an email address. Failed
  attempts count against the account, whichever way it was named.
- `POST /users` refuses a user name containing "@" (`Must not contain "@"`).
- The `sign-in-failed` problem's title is now "Incorrect user name, email
  address or password".
- A quest's stops have `activatesItself` (administrators only; set it in
  `POST /quests` and `PATCH /quests/{questName}`, kept by copies). Such a stop
  is `inProgress` as soon as it's reached, with `activationTime` equal to its
  `startTime`, and sends `puzzleActivated` with `puzzleStarted`; activating it
  with a code is a `wrong-state` problem. `GET /quests/{questName}/qr-cards`
  leaves such stops out, and is `not-found` when every stop is one.

## 1.7.0 — 2026-12-06

### Administrators

- The quest list's Copy and Delete buttons sit side by side, rather than
  Delete under Copy.
- Every administrators' screen says at its foot which release of the server
  is running, its commit, and the API's version. A server built from a later
  commit, such as `main`, says it's unreleased, after the last release.

### The API

- API version 1.3.0: `GET /server` tells administrators the server's version,
  whether it's that release or a later commit (`release`), the commit it was
  built from, and the API's version.

### Running the site

- The server's `starting` log line includes its version, and whether it's a
  release (`release`): images built from a `vX.Y.Z` tag are, and those from
  `main` aren't.

## 1.6.0 — 2026-12-06

### Running the site

- The site, the apps' server and Twilio's webhooks are all at
  play.questoffscreen.com; thepuzzlequest.com is for email only (decision
  0029). The README and the settings' examples say so.
- The site runs only on the Docker server. The cPanel deployment files and
  `PQ_INFRASTRUCTURE_URL` are gone (decision 0030): a server's leftover
  `PQ_INFRASTRUCTURE_URL` setting is ignored.
- The server runs on Node.js 26, the current long-term support version,
  instead of 24. Nothing changes on the server beyond `./update.sh` with the
  new version. Developers need Node 26 (`fnm install` reads `.nvmrc`).

## 1.5.0 — 2026-12-05

### Administrators

- A quest can be copied for other teams or players, from its console's
  "Copy for other players" or the quests list's Copy. The copy has the same
  stops in the same order, with their card words, the same privacy and
  texting setting, and the puzzle master's challenges; its teams and players
  start from the beginning, and nothing of the original's play comes with
  it. Its stops keep the original's activation codes, so the same printed QR
  cards serve both, unless the administrator unticks "Keep the activation
  codes".
- Uploading a replacement for a puzzle's picture, recording or film that's
  too large, or that stops part way, keeps the file the puzzle had; it was
  lost.

### The API

- API version 1.2.0: `POST /quests/{questName}/copies` copies a quest for
  other entrants, unstarted, keeping its activation codes unless
  `keepActivationCodes` is false.

### Running the site

- Puzzle media can be kept in a bucket of an S3-compatible service, such as
  Amazon S3, Cloudflare R2, Backblaze B2 or Google Cloud Storage, with the
  new `PQ_MEDIA_*` settings. Puzzles still show it at `/puzzleData/…`, which
  redirects to the bucket's public address. Without the settings, media stays
  in `storage/puzzleData`, as before. The `starting` log line says where
  media is kept.
- Backups and restores copy the media of whichever is configured: the
  folder or the bucket.
- The server can run in Docker on a server of its own: a container image,
  published to GitHub's container registry from `main` and each release,
  and `deploy/`, with Docker Compose running Caddy (for HTTPS), the app,
  and SeaweedFS (a bucket for puzzle media), and scripts to set it up,
  update it to a version and back it up. See the README's "Deployment with
  Docker".
- A media command, `node apps/api/dist/media/cli.js`, copies a folder of
  media into the media store (`import`), as moving from the old server
  does, and lists what the store holds (`list`).

## 1.4.0 — 2026-12-01

### Everyone

- PuzzleQuest is now Quest Offscreen, on every page, email, page title and
  the puzzle master's greeting. The game is at play.questoffscreen.com, and
  the greeting says to sign in there or in the Quest Offscreen mobile app.
  The legal pages link there too; the business behind it is still The Puzzle
  Quest Game, and the contact addresses are unchanged.
- The terms' link to the privacy notice works; it pointed to a page that
  doesn't exist.

### The API

- The API's description is titled "Quest Offscreen API". Nothing else in it
  changed.

### Running the site

- The server can answer on a second address, `PQ_INFRASTRUCTURE_URL`, for
  the apps and Twilio's webhooks (thepuzzlequest.com), while `PQ_BASE_URL` is
  the game's website (play.questoffscreen.com). Pages opened on the second
  address are sent to the same page on the website, and Twilio's signatures
  are accepted for either address.

## 1.3.0 — 2026-11-14

### Running the site

- The deployment's build no longer runs out of memory on the host. The
  dependency updates had installed a second, newer copy of the web app's
  bundler (rolldown) beside the one Vite uses, and the build loaded both. The
  web app uses Vite's copy again, and CI fails if two are ever installed.

### Everyone

- A support page, `/policies/support.html`, with how to contact us and
  answers to common questions, for the App Store's support link.
- A page saying how to delete an account, `/policies/delete-account.html`:
  in the app, on the website, or by email if you can't sign in, and what's
  deleted and what's kept. Google Play links to it from the app's listing.
- The privacy notice covers the PuzzleQuest app: the camera (used only to
  scan a stop's QR code), push notification tokens, the answers and times
  kept with a quest, and the services that send email, text messages and
  notifications. It now says the site's one cookie keeps you signed in and
  nothing tracks you for analytics or advertising, and its broken links (the
  request page and the cookie notice) point to the account deletion page and
  the cookie notice.
- The cookie notice says what the site really keeps: one cookie, which keeps
  you signed in, the site's own files for working offline, and, for a tab, a
  quest's share link. Nothing is used for analytics or advertising.

### Running the site

- Apple's push notification keys can be limited to one environment, and the
  server can now hold one for each: `PQ_APNS_SANDBOX_KEY_FILE` and
  `PQ_APNS_SANDBOX_KEY_ID` name the Sandbox key, for apps built and run from
  Xcode, beside the Production key in `PQ_APNS_KEY_FILE` and `PQ_APNS_KEY_ID`,
  for apps from the App Store and TestFlight. Each phone's notifications are
  signed with its environment's key. Without the new settings, the one key
  signs for both, as before. The `starting` line in the log says whether the
  sandbox has its own key (`iosSandboxKey`), and Apple's refusals name the
  environment.

## 1.2.0 — 2026-11-13

### Everyone

- The site has a new look in PuzzleQuest's brand colors: aubergine headers and
  banners in place of black, purple buttons and links in place of blue, and a
  gold finish line. The puzzle-piece logo, now pale gold, sits beside the name
  at the top of every page.
- New icons for browser tabs, and for adding the site to an iPhone's or iPad's
  home screen. Phone browsers color their toolbar to match.

## 1.1.2 — 2026-11-12

### Running the site

- The log now says, when the server starts, which platforms it can send push
  notifications to, and each time it sends them, to how many phones, on which
  of Apple's services, and how many were accepted. Before, a notification
  Apple accepted, and one never sent, both left nothing in the log.

## 1.1.1 — 2026-11-12

### The API

- A quest's `textPlayersWithApp` is now off by default: the puzzle master's
  messages are texted only to players without the app (whose phones don't get
  its push notifications), unless the quest turns it on. Quests made with
  1.1.0 keep the setting they were made with; quests made before then, and
  new ones, don't text players who have the app.

### Administrators

- The quest console's "Text players who have the app" starts unticked, and
  says that players with the app's notifications aren't texted unless it's
  ticked.

## 1.1.0 — 2026-11-12

### The API

- Apps can register a phone for push notifications with
  `PUT /sessions/current/push-target`, giving its platform, token, Apple
  environment, and optionally the kinds of notification it wants, and stop
  them with `DELETE`. A phone belongs to the session that registered it, so
  signing out ends its notifications.
- Players' phones are sent push notifications when their quest starts, when
  the puzzle master pauses or resumes it, when a teammate solves a stop, and,
  once every entry in a race has finished, where they came. They never show
  a solution or a hint, how many stops a quest has, or a rival's progress
  during a race, and the player who caused one isn't sent it. What a
  notification carries is described as `PushNotification` in the API's
  description, and published with each release as `push-notifications.json`.
- The puzzle master's messages reach players in the app as well as by text.
  A player's quest (`GET /quests/{questName}`) shows its entry's `messages`
  and its `challenge`; players answer a challenge with
  `POST /quests/{questName}/challenge/answers`, or by text as before, and a
  right answer shows every teammate the confirmation for the venue's staff.
  Players with the app are sent each message as a push notification
  (`message`). The entry's players and staff following the quest are sent
  `messageSent` and `challengeAnswered`; others, only `questUpdated`.
- A challenge's expected response is now keywords, separated by commas,
  matched as puzzle answers are: an answer is right if it contains each, in
  any letter case and whatever its spacing and punctuation. Before, a texted
  reply had to match the whole response exactly.
- Each challenge sent is kept with the quest: `GET /quests/{questName}/challenges`
  lists them, and a text-messages route given a `challengeId` sends one again.
- A quest's `textPlayersWithApp`, on by default, can be turned off to stop
  texting players who have the app, which shows them the messages anyway.

### Administrators

- The quest console's "Message the players" (formerly "Text the players")
  says who a message reaches, and sets a challenge with the answer's keywords
  and a confirmation for the venue's staff. Challenges sent before are listed
  in it, each sent again to the team chosen with one tap.
- The console shows each team's messages, newest first, and its challenge:
  what it waits for, or when it was answered, and whether in the app or by
  text, as it happens.
- A quest's console has a "Text players who have the app" setting, which saves
  as soon as it's changed.

### Running the site

- The server sends push notifications to iPhones through Apple's service and
  to Android phones through Firebase, each when its settings are on the host:
  `PQ_APNS_KEY_FILE`, `PQ_APNS_KEY_ID`, `PQ_APNS_TEAM_ID` and
  `PQ_APNS_BUNDLE_ID` for Apple, and `PQ_FCM_SERVICE_ACCOUNT_FILE` for
  Firebase. The two files are the services' key files, kept on the host
  outside the application's folder; the server won't start if either can't
  be read. A phone either service says is gone is forgotten.

## 1.0.2 — 2026-11-12

### The API

- Starting and resetting a quest now send its followers `questUpdated` over
  the live-update websocket, as pausing and the puzzle master's other changes
  do, so a screen following the quest shows them at once. Before, they sent
  nothing, and a quest reset while a player had it open showed only at the
  screen's next fetch.

## 1.0.1 — 2026-11-11

### The API

- The API's description no longer says responses can't have fields it
  doesn't list. Version 1 may add fields, and a client generated from 1.0.0's
  description (such as with Apple's Swift OpenAPI Generator) would have
  rejected them. What the API sends is unchanged.

## 1.0.0 — 2026-11-11

The first stable release. What PuzzleQuest does at 1.0:

### Players

- Sign up, verify an email address, reset a forgotten password, and delete
  their account.
- Join a team with its join code.
- See the quests they play, kept up to date as they start and finish.
- Play a quest stop by stop: activate each stop by scanning its QR code or
  typing its code, solve its puzzle (text, image, audio, or video), and reveal
  hints, each adding its time penalty. The clock shows their time as they go.
  How long a quest is stays hidden until they finish it.
- Race other teams on the same quest, and see the standings once their team
  finishes.
- Answer the puzzle master's text messages by replying to them.

### Spectators

- Follow a quest as it happens, on a phone or a big screen, without signing
  in, or through a share link when the quest is private.
- In a race, follow a live leaderboard, ranked by total time; while a race is
  on, each team's progress stays hidden from the others.

### Staff

- Follow every quest, see where each team is, and show the players any stop's
  QR code.

### Administrators

- Write puzzles, with hints and their penalties, and upload their media.
- Build quests from puzzles, in any order, with an activation code and an
  optional card word for each stop; make a quest public or private; enter
  players or teams.
- Run quests from the console: start, pause, resume, and reset a quest for
  one entrant or all of them; skip or reset a stop; text the players; and
  read the quest's event log.
- Print a quest's run book, and its QR codes as business cards.
- Manage users, their roles, and teams.

### The API

- Version 1 of the API, at `/api/v1`, used by the web app and open to native
  apps: described by OpenAPI at `/api/v1/openapi.json`, with a reference at
  `/api/v1/docs`.
- Sessions by cookie for the web, and by bearer token for apps.
- Live updates over a websocket at `/api/v1/updates`, with tickets.
- Errors as problem details (RFC 9457), each with a documented type.
- Version 1 only grows from here: routes, fields, values, and live-update
  messages may be added, but nothing is removed or changed
  ([decision 0023](docs/decisions/0023-api-conventions.md)).

# Decisions

Why Quest Offscreen is built the way it is: one short record per significant
decision (see [0001](0001-record-decisions.md)). Read the relevant one before
reopening a question; add one when a change settles a question others will
ask.

- [0001. Record decisions](0001-record-decisions.md)
- [0002. TypeScript, strict, compiled by TypeScript 7](0002-typescript.md)
- [0003. One repository, with npm workspaces](0003-npm-workspaces.md)
- [0004. Sessions in the database, not JWTs](0004-database-sessions.md)
- [0005. The API first, described by its own code](0005-api-first.md)
- [0006. Names in URLs, IDs inside, ready for organizations](0006-names-in-urls-ids-inside.md)
- [0007. The game's rules as pure functions](0007-game-rules-as-pure-functions.md)
- [0008. React for the web front end](0008-react.md)
- [0009. The React app's libraries](0009-react-stack.md)
- [0010. The web app uses only the public API](0010-public-api-only.md)
- [0011. Players never learn how long a quest is](0011-quest-length-stays-hidden.md)
- [0012. A strict Content Security Policy](0012-strict-content-security-policy.md)
- [0013. Browser tests with WebdriverIO over WebDriver BiDi](0013-browser-tests-webdriverio-bidi.md)
- [0014. Contract tests on both sides of the API](0014-contract-tests.md)
- [0015. A hand-written service worker](0015-hand-written-service-worker.md)
- [0016. Structured logs on standard error](0016-logging.md)
- [0017. Our own backups, ready but not active](0017-backups.md)
- [0018. Deploys build on the host](0018-deploy-by-building-on-the-host.md)
- [0019. The live-update websocket is authorized with tickets](0019-live-update-tickets.md)
- [0020. Share links are stored, hashed tokens](0020-stored-share-links.md)
- [0021. Native apps in SwiftUI and Kotlin, in their own repositories](0021-native-apps.md)
- [0022. A quest's players are entries, each with its own progress](0022-quest-entries.md)
- [0023. The API's conventions, for version 1.0](0023-api-conventions.md)
- [0024. Push notifications, sent by the API to phones registered with a session](0024-push-notifications.md)
- [0025. The puzzle master's messages and challenges reach the apps too](0025-puzzle-master-challenges-in-the-apps.md)
- [0026. Quest Offscreen, on a public domain and an infrastructure domain](0026-quest-offscreen.md)
- [0027. Puzzle media in a store: the server's folder, or an S3-compatible bucket](0027-media-stores.md)
- [0028. The server runs in Docker on a VPS, from an image CI builds](0028-docker-deployment.md)
- [0029. One address: thepuzzlequest.com is for email only](0029-one-address.md)
- [0030. After cPanel: the Docker server alone, at one address](0030-after-cpanel.md)
- [0031. A quest's stops apart from its entries, once, before any public client](0031-stops-apart-from-entries.md)
- [0032. How a quest starts, and when a quest gets a setting](0032-how-a-quest-starts.md)

To add one, copy the shape of an existing record (status, date, context,
decision, consequences, alternatives), number it next, and add it here. A
reversed decision keeps its record, marked **superseded by** the new one.

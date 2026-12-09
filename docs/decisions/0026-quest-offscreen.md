# 0026. Quest Offscreen, on a public domain and an infrastructure domain

- **Status:** accepted; its "two domains, one server" is **superseded by**
  [0029](0029-one-address.md)
- **Date:** 2026-12-01

## Context

The product was called PuzzleQuest, but other games already use that name,
as one word and as "Puzzle Quest". It needed a name of its own before the
iPhone and Android apps went to the stores, because an app's ID can never
change once it's submitted, and the IDs carried the old name
(`com.thepuzzlequest.*`).

The site, the apps' production server and Twilio's webhooks were all on
thepuzzlequest.com. That domain's email addresses are also the accounts for
the services behind the site (Twilio, MongoDB Atlas and others), so it stays.

## Decision

**The product is Quest Offscreen.** The puzzle-piece Q logo stays; its Q now
stands for Quest. Everything a person sees says Quest Offscreen, and so do
the code's own names: the npm packages are `@questoffscreen/*`, and the apps'
ID is `com.questoffscreen.questoffscreen`.

**The business keeps its name.** The legal pages still name the business,
The PuzzleQuest Game, which is how it's registered with the carriers for
texting. The SMS consent text and the texts themselves name both, as "Quest
Offscreen by The PuzzleQuest Game" (since server 1.9.2), so players know the
game and the carriers' registration still matches.

**Two domains, one server.** play.questoffscreen.com is the game's website
(`PQ_BASE_URL`): emailed links, the legal pages and the apps' links to them
point there. questoffscreen.com itself is the marketing and sales site, which
this server doesn't answer for. thepuzzlequest.com is for infrastructure
(`PQ_INFRASTRUCTURE_URL`): the apps' production server, and the address
Twilio's webhooks are set to. A browser opening a page there is sent to the
same page on play.questoffscreen.com with a permanent redirect, so old bookmarks
and printed QR codes still work. API calls and webhooks are answered where
they arrive, and Twilio's signatures are accepted for either address.

**Names the outside world holds stay.** The cPanel account and its paths, the
MongoDB database, the Firebase project, the `PQ_` settings and the
repositories keep their names: changing them would mean moving data or
accounts, for nothing a player sees. The contact addresses stay at
@thepuzzlequest.com.

## Consequences

- Same-origin checks, the Content Security Policy and emailed links follow
  `PQ_BASE_URL` alone, so browsers use only play.questoffscreen.com. A page left
  open on thepuzzlequest.com from before the change can't send changes until
  it's reloaded, which sends it to play.questoffscreen.com.
- Both addresses must point at the application, each with a certificate.
- The apps accept only thepuzzlequest.com and its subdomains as servers, as
  before; their support and privacy links go to play.questoffscreen.com.
- The apps need a new App ID in Apple's developer account and a new Android
  app in the Firebase project, and the server's `PQ_APNS_BUNDLE_ID` must
  change with the iPhone app's ID.
- The organization stored in an existing database keeps the display name
  "PuzzleQuest" it was created with; a new database gets "Quest Offscreen".

## Alternatives considered

- **Everything on questoffscreen.com**, with thepuzzlequest.com only
  redirecting. Simpler on the server, but it would move the apps and Twilio
  onto the public domain, and the infrastructure accounts belong to the old
  one.
- **Serving the site on both domains.** It would need both origins trusted
  for cookies and websockets, and would leave people on two addresses for
  one site.
- **Renaming the business too.** It would mean registering again with the
  carriers for texting, for a name players rarely see.

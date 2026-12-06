# 0029. One address: thepuzzlequest.com is for email only

- **Status:** accepted; keeping `PQ_INFRASTRUCTURE_URL` is **superseded by**
  [0030](0030-after-cpanel.md)
- **Date:** 2026-12-05
- **Supersedes:** the "two domains, one server" part of
  [0026](0026-quest-offscreen.md)

## Context

[0026](0026-quest-offscreen.md) kept thepuzzlequest.com as the
infrastructure address (`PQ_INFRASTRUCTURE_URL`): the apps' production
server and Twilio's webhooks stayed there, while the website moved to
play.questoffscreen.com. That avoided moving the apps and Twilio during the
rename.

Since then the site has moved to its own server
([0028](0028-docker-deployment.md)), and the apps haven't reached the stores
yet, so nothing installed on a phone depends on the old address. Keeping it
would mean two names with certificates on the new server, and apps that ask
for one domain while their links go to another.

## Decision

**Everything is at play.questoffscreen.com**: the website, the API the apps
call, the live-update websocket, and Twilio's webhooks. The apps' production
server is https://play.questoffscreen.com, and release builds accept only
questoffscreen.com and its subdomains as servers.

**thepuzzlequest.com is for email only.** Its email addresses stay the
public contacts and the accounts behind the services, as 0026 said. Its DNS
and email stay on the old cPanel account; its web address no longer points at
the site.

`PQ_INFRASTRUCTURE_URL` stays in the server, empty, for a deployment that
needs a second address.

## Consequences

- Twilio's webhooks are set to play.questoffscreen.com in the Twilio
  console.
- The apps change their production server and allowlist before their first
  store release, and pin the server release (1.5.0) whose API has only the
  new title.
- Old links and printed QR codes on thepuzzlequest.com stop working. There
  are no players yet, so there are none to keep.
- The server needs one host name and certificate for the site, and one for
  its media.

## Alternatives considered

- **Keeping 0026's split.** It works, but costs a second host name and keeps
  two domains in the apps, for no player's benefit.
- **Redirecting thepuzzlequest.com to the site.** It would need the old
  domain's web address kept pointing at a server, for links nobody has yet.

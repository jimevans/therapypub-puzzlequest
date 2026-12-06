# 0030. After cPanel: the Docker server alone, at one address

- **Status:** accepted
- **Date:** 2026-12-06
- **Supersedes:** the part of [0029](0029-one-address.md) that kept
  `PQ_INFRASTRUCTURE_URL`

## Context

The site has moved to the Docker server ([0028](0028-docker-deployment.md)),
at play.questoffscreen.com alone ([0029](0029-one-address.md)). The cPanel
app is stopped and its cron jobs removed. 0028 kept the cPanel deployment
files until then, and 0029 kept `PQ_INFRASTRUCTURE_URL`, empty, for a
deployment that might need a second address.

## Decision

**The cPanel deployment goes**: `.cpanel.yml`, `apps/api/loader.cjs`,
`scripts/rotate-log.sh` (Docker keeps the logs in bounds), the README's
cPanel instructions, and CI's check that only one copy of rolldown is
installed, which the shared host needed.

**So does the second address**: `PQ_INFRASTRUCTURE_URL`, the redirect of
pages opened on it, and accepting Twilio's signatures for it. Twilio's
signatures are checked against `PQ_BASE_URL` alone.

## Consequences

- The README describes one deployment, the Docker server's.
- A leftover `PQ_INFRASTRUCTURE_URL` in a server's `app.env` is ignored.
- Webhooks set in the Twilio console must start with `PQ_BASE_URL`.

## Alternatives considered

- **Keeping the second address, unused.** It's code and tests for a case
  nobody has. If one comes, a redirect in Caddy covers pages, and Twilio's
  webhooks can move to the site's address, as they did.

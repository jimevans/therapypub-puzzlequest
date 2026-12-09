# 0031. A quest's stops apart from its entries, once, before any public client

- **Status:** accepted
- **Date:** 2026-12-08
- **Amends:** [0023](0023-api-conventions.md), once: version 1 drops fields
  in one release, then only grows again

## Context

A quest's stops were described only inside its entries: every entry of the
administrator's view (`GET /quests/{questName}`) repeated each stop's
activation code, card word, setting, solution and every hint beside that
entry's progress, and every entry of the staff view repeated each stop's
code, name and hint count. Clients read a quest's stops from its first
entry.

Templates (backlog item 3) are quests no one plays, so they have no entries,
and with nowhere else to describe their stops they couldn't be read at all.
The quest's definition had to be described apart from its entries. Leaving
the old fields in the entries as well would have kept every stop's
definition twice in every response.

0023 says version 1 only grows. But no client outside this repository uses
these views yet: the apps aren't public, and use only the player's view,
which this doesn't change; the website deploys with the server.

## Decision

**A quest is described in two parts: how it's defined, and how each entry is
doing.** The administrator's view gains `stops`, each stop's definition
(puzzle, code, card word, whether it activates itself, solution, every
hint), and `template`, with a template's own settings. The staff view gains
`stops` with what staff need (puzzle, code, whether it activates itself,
hint count; no solution or hint text).

**Entries keep only progress, and what the entry has earned.** In the
administrator's view, an entry's stops lose `activationCode`, `cardWord`
and `activatesItself`, and their hints and solution are those the entry has
earned (the hints revealed; the solution once solved), as players already
saw. In the staff view, an entry's stops lose `activationCode`,
`displayName` and `hintCount`.

**This is the one exception to 0023**, made before any public client
exists. CI's breaking-change check would refuse the staff view's change
(its removed fields were required), so `.github/oasdiff-ignore.txt` lists
exactly those three removals for the pull request that makes them, and the
next pull request removes it. The administrator's view's removed fields were
optional, which the check doesn't count as breaking, and its hints and
solution change in content, which no schema check can see: this record is
what says so. After this, version 1 only grows again.

The player's view, and the apps, are unchanged: players get no `stops`, and
their entries carry what they've earned, as before.

## Consequences

- Templates are read like any quest, with `entries: []`.
- The website reads a quest's stops from `stops`, not its first entry.
- Each stop is described once in a response, whatever the number of
  entries.
- If activation codes become different for each entry (noted as a possible
  change), the code moves from `stops` to each entry's progress, an addition
  0023 allows.

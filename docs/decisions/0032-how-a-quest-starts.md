# 0032. How a quest starts, and when a quest gets a setting

- **Status:** accepted
- **Date:** 2026-12-12

## Context

A quest's entries could start in three ways, each added on its own: staff
pressed Start in the console; a player called the quest number, which
started every waiting entry the caller had, in every quest; and a template
could start each player's copy as soon as it was made (`startCopies`). A
review (backlog item 9) found that a call could start a quest meant for
another day, and proposed one more switch to allow calls per quest.

Quests already had several one-off settings (private, template, start
copies, give to new players, text app players), and more were coming, such
as sponsored stops. Each was reasonable alone; together they made the
editor a list of unrelated switches.

Events start differently: some with a puzzle that leads players to call the
quest number, others when staff start them. Players are rarely booked on
more than one quest at a time, so a scheduled start time isn't needed.

## Decision

**A quest has one setting for how it starts, `startedBy`:** `staff` (the
default), `phone` (a player calling or texting the quest number, as well as
staff), or,
only for a template, `copy` (each copy as soon as it's made). Staff can
always start a quest from its console. A call, or any text other than a
texting keyword (STOP, START, HELP and the like), starts only waiting
entries of quests set to `phone`; a quest not started has no challenges for
a text to answer, so a text that starts one isn't also taken as an answer. A template's setting passes to its copies, a copy
started as it's made being started by staff after that.

`startCopies` stays in the API, as version 1 only grows: it reads as
`startedBy` is `copy`, and setting it on a template sets `startedBy`.
Quests stored before this have no `startedBy`, and read as `copy` for a
template with `startCopies` and `staff` otherwise, so no data is changed.

**The editor groups a quest's settings** by what they're about: who plays
it, how it starts, and who can follow it.

**A new setting is added only when quests really differ.** Prefer a fixed
rule that suits every quest; add a setting only when the administrator
would choose differently from one quest to the next, and give it a place in
one of the groups, or a new group, rather than a switch of its own.

## Consequences

- Calls no longer start quests set to be started by staff, so a quest that
  starts with a call or text must be set to `phone` before its event.
- Faked caller ID can still start a quest, but only one set to `phone` that
  hasn't started; the harm is an early clock, which a reset undoes.
- The apps aren't affected: they start nothing.

## Alternatives

- **A switch per quest allowing calls**, beside `startCopies`: one more
  unrelated setting, and two that could disagree.
- **Starting by call only when one quest is waiting**: no setting, but
  players booked on two quests couldn't start either by calling.
- **A spoken menu** ("press 1 for…"): friendliest when several are waiting,
  but the most work, for a case that's rare.
- **A scheduled start time** for each quest, with calls starting only quests
  near theirs: answers more questions, but needs the apps to show it, and
  players are rarely booked on more than one quest.
- **Verifying phone numbers** by a texted code before calls count: stops
  faked caller ID, but needs new screens on the website and in both apps.

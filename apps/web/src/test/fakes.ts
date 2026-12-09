// Answers for tests to fake from the API client, shaped as openapi-fetch
// returns them. Every faked answer is checked against the API's description
// after each test (see setup.ts), so these build complete ones.
import type { Schemas } from "@questoffscreen/api-client";
import description from "@questoffscreen/api-client/openapi.json" with { type: "json" };

/** The status of each problem type, from the table in the description. */
const STATUS_OF_PROBLEM = new Map(
  [
    ...description.info.description.matchAll(
      /\| `(\/problems\/[\w-]+)` \| (\d+) \|/g
    ),
  ].map(([, type, status]) => [type, Number(status)])
);

/**
 * A successful answer.
 * @param data the body, if there is one
 * @param status the status
 * @returns the answer
 */
export function ok(data?: unknown, status = 200) {
  return { data, response: new Response(null, { status }) };
}

/**
 * A refusal: a problem, with its type's status.
 * @param type the problem's type, without /problems/, such as "not-found"
 * @param detail what went wrong
 * @param errors for an invalid request, each problem with it
 * @returns the answer
 */
export function refusal(
  type: string,
  detail = "Refused",
  errors?: Schemas["FieldError"][]
) {
  const status = STATUS_OF_PROBLEM.get(`/problems/${type}`);
  if (status === undefined) {
    throw new Error(`The API has no problem of type /problems/${type}`);
  }
  return {
    error: {
      type: `/problems/${type}`,
      title: "Refused",
      status,
      detail,
      ...(errors ? { errors } : {}),
    },
    response: new Response(null, { status }),
  };
}

/** The answer when nobody's signed in, or their session has ended. */
export function signedOut() {
  return refusal("sign-in-required", "Sign in to do this");
}

/** The answer when something went wrong on the server. */
export function serverError() {
  return refusal("unexpected", "An unexpected error occurred");
}

/**
 * A user, as the API describes one.
 * @param fields what differs from a verified player
 * @returns the user
 */
export function aUser(fields: Partial<Schemas["User"]> = {}): Schemas["User"] {
  return {
    id: "1",
    userName: "player",
    displayName: "The Player",
    email: "player@example.com",
    emailVerified: true,
    phone: "",
    sms: false,
    role: "player",
    ...fields,
  };
}

/** A team that plays quests in tests, as an entrant. */
export const THE_REDS = {
  kind: "team",
  name: "reds",
  displayName: "The Reds",
} as const;

/**
 * A quest played by one team or player, from its definition and its one
 * entry's progress written side by side, as quests were before they could
 * have several entries.
 * @param quest the quest's name and display name, its visibility if any, and
 *  the entry's status, progress and puzzles
 * @param entrant who plays it
 * @param id the entry's ID
 * @returns the quest, with its one entry
 */
export function withOneEntry<
  Quest extends { questName: string; displayName: string; visibility?: string },
>(quest: Quest, entrant: object = THE_REDS, id = "entry-1") {
  const { questName, displayName, visibility, ...entry } = quest;
  return {
    questName,
    displayName,
    ...(visibility === undefined ? {} : { visibility }),
    entries: [{ id, entrant, ...entry }],
  };
}

/** A stop as fixtures write it: its definition beside an entry's progress. */
interface FixtureStop {
  puzzleName: string;
  displayName?: string;
  activationCode?: string;
  cardWord?: string | null;
  activatesItself?: boolean;
  solutionText?: string;
  hints?: unknown[];
  hintCount?: number;
}

/**
 * A quest as the administrator's view has it (decision 0031): each stop's
 * definition once, in the quest's stops, and each entry's progress alone.
 * Fixtures write stops' codes, card words and settings beside the first
 * entry's progress, for brevity; this moves them. A quest that already has
 * its stops is left as it is.
 * @param quest the quest, with its entries
 * @returns the quest as the API gives it
 */
export function asAdminQuest<
  Quest extends { entries: { puzzles: FixtureStop[] }[] },
>(quest: Quest) {
  if ("stops" in quest) {
    return quest;
  }
  const first = quest.entries[0]?.puzzles ?? [];
  return {
    template: false,
    ...quest,
    stops: first.map((stop) => ({
      puzzleName: stop.puzzleName,
      displayName: stop.displayName ?? stop.puzzleName,
      activationCode: stop.activationCode ?? `${stop.puzzleName}-code`,
      cardWord: stop.cardWord ?? null,
      activatesItself: stop.activatesItself ?? false,
      solutionText: stop.solutionText ?? "",
      hints: stop.hints ?? [],
    })),
    entries: quest.entries.map((entry) => ({
      ...entry,
      puzzles: entry.puzzles.map(
        ({
          activationCode: _code,
          cardWord: _word,
          activatesItself: _itself,
          ...progress
        }) => progress
      ),
    })),
  };
}

/**
 * A quest as the staff view has it (decision 0031): each stop's definition
 * once, in the quest's stops, and each entry's progress alone. Fixtures
 * write stops' names, codes and hint counts beside the first entry's
 * progress; this moves them. A quest that already has its stops is left as
 * it is.
 * @param quest the quest, with its entries
 * @returns the quest as the API gives it
 */
export function asStaffQuest<
  Quest extends { entries: { puzzles: FixtureStop[] }[] },
>(quest: Quest) {
  if ("stops" in quest) {
    return quest;
  }
  const first = quest.entries[0]?.puzzles ?? [];
  return {
    ...quest,
    stops: first.map((stop) => ({
      puzzleName: stop.puzzleName,
      displayName: stop.displayName ?? stop.puzzleName,
      activationCode: stop.activationCode ?? `${stop.puzzleName}-code`,
      activatesItself: stop.activatesItself ?? false,
      hintCount: stop.hintCount ?? 0,
    })),
    entries: quest.entries.map((entry) => ({
      ...entry,
      puzzles: entry.puzzles.map(
        ({
          displayName: _name,
          activationCode: _code,
          activatesItself: _itself,
          hintCount: _count,
          ...progress
        }) => progress
      ),
    })),
  };
}

/** The running server's release, as GET /server tells administrators. */
export const SERVER_INFO = {
  version: "1.6.0",
  release: true,
  commit: "0123456789abcdef0123456789abcdef01234567",
  apiVersion: "1.3.0",
};

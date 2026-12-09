// Tests of the v1 API's quests, through the whole application: what players
// and administrators see, managing quests, running them, and their event
// logs. Pausing, rescue actions, and text messages have their own files;
// who may use each route is in the authorization matrix.
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import request from "supertest";
import { startSessions } from "../sessions.js";
import { assigneeIdsOf, entryIdOf } from "../references.js";

const { createApp } = await import("../../src/createApp.js");
const { PuzzleModel } = await import("../../src/models/puzzle.model.js");
const { QuestModel } = await import("../../src/models/quest.model.js");
const { QuestEventModel } =
  await import("../../src/models/questEvent.model.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");
const QuestService = await import("../../src/services/quest.service.js");
const ChallengeService =
  await import("../../src/services/challenge.service.js");
const { subscribeQuestEventHandlers } =
  await import("../../src/events/subscribers.js");

let mongoServer: MongoMemoryServer | undefined;
let app: Express;
let sessions: Record<string, string> = {};
let unsubscribe: () => void = () => {};

beforeAll(async () => {
  mongoServer = await startTestDatabase();
  await mongoose.connect(mongoServer.getUri());
  await QuestModel.init();
  app = createApp();
}, 120000);

afterAll(async () => {
  unsubscribe();
  await mongoose.disconnect();
  await mongoServer?.stop();
});

beforeEach(async () => {
  unsubscribe();
  unsubscribe = subscribeQuestEventHandlers();
  await Promise.all([
    UserModel.deleteMany({}),
    PuzzleModel.deleteMany({}),
    QuestModel.deleteMany({}),
    QuestEventModel.deleteMany({}),
  ]);
  await UserModel.create(
    (["admin", "player", "other"] as const).map((userName) => ({
      userName,
      displayName: userName,
      email: `${userName}@example.com`,
      password: "hash",
      authorizationLevel:
        userName === "admin"
          ? AuthorizationLevel.ADMIN
          : AuthorizationLevel.USER,
    }))
  );
  await PuzzleModel.create(
    ["first", "second", "third"].map((name) => ({
      name,
      displayName: name.toUpperCase(),
      solutionKeyword: name,
      solutionDisplayText: `${name} solution`,
      hints: [
        { text: "first hint", timePenalty: 60 },
        { text: "second hint", solutionWarning: true, timePenalty: 300 },
      ],
    }))
  );
  await QuestService.createQuest({
    name: "quest",
    displayName: "Quest",
    entrants: [{ kind: "user", name: "player" }],
    puzzles: [
      { puzzleName: "first", activationCode: "code-1" },
      { puzzleName: "second", activationCode: "code-2" },
      { puzzleName: "third", activationCode: "code-3" },
    ],
  });
  sessions = await startSessions("admin", "player", "other");
});

type Role = "admin" | "player" | "other";

function as(
  role: Role,
  method: "get" | "post" | "patch" | "delete",
  path: string
) {
  return request(app)
    [method](`/api/v1${path}`)
    .set("Authorization", `Bearer ${sessions[role]}`);
}

function bodyOf(response: request.Response) {
  return JSON.parse(response.text);
}

/** Starts the quest and has the player solve the first puzzle and reveal a
 * hint on the second. */
async function playSome() {
  const player = await assigneeIdsOf("player");
  await QuestService.startQuest("quest");
  await QuestService.activatePuzzle("quest", "first", player, "code-1");
  await QuestService.finishPuzzle("quest", "first", player, "first");
  await QuestService.activatePuzzle("quest", "second", player, "code-2");
  await QuestService.getPuzzleHint("quest", "second", player);
  const kept = await ChallengeService.keepChallenge("quest", {
    message: "Ring the bell",
    answer: "reply",
    confirmation: "Thanks",
  });
  if (kept.status === "error") {
    throw new Error(kept.message);
  }
  const entryId = await entryIdOf("quest");
  await ChallengeService.recordMessage("quest", entryId, "Welcome!");
  await ChallengeService.recordMessage(
    "quest",
    entryId,
    "Ring the bell",
    kept.data
  );
}

describe("a quest, as its player sees it", () => {
  it("is hidden until it starts", async () => {
    expect((await as("player", "get", "/quests/quest")).status).toBe(404);
  });

  it("shows only the puzzles reached, revealed hints, and solved puzzles' solutions", async () => {
    await playSome();

    const quest = bodyOf(await as("player", "get", "/quests/quest"));

    expect(quest).not.toHaveProperty("visibility");
    expect(quest.entries).toHaveLength(1);
    const [entry] = quest.entries;
    expect(entry).not.toHaveProperty("textResponse");
    expect(entry).not.toHaveProperty("textResponseConfirmation");
    expect(entry.messages).toEqual([
      { text: "Welcome!", sentAt: expect.any(String), challenge: false },
      { text: "Ring the bell", sentAt: expect.any(String), challenge: true },
    ]);
    // Neither its answer nor, until it's answered, its confirmation.
    expect(entry.challenge).toEqual({
      challengeId: expect.any(String),
      message: "Ring the bell",
      sentAt: expect.any(String),
      answeredAt: null,
      answeredVia: null,
    });
    const [solved, current, ...rest] = entry.puzzles;
    expect(rest).toEqual([]);
    expect(solved).toMatchObject({
      puzzleName: "first",
      displayName: "FIRST",
      status: "completed",
      hintsRevealed: 0,
      solutionText: "first solution",
      hints: [],
    });
    expect(current).toMatchObject({
      status: "inProgress",
      hintsRevealed: 1,
      startTime: expect.any(String),
      activationTime: expect.any(String),
      endTime: null,
    });
    expect(current).not.toHaveProperty("solutionText");
    expect(current.hints).toEqual([
      { text: "first hint", solutionWarning: false, timePenaltySeconds: 60 },
    ]);
    for (const puzzle of entry.puzzles) {
      expect(puzzle).not.toHaveProperty("activationCode");
      expect(puzzle).not.toHaveProperty("cardWord");
    }
  });

  it("is hidden from other players", async () => {
    await playSome();

    const response = await as("other", "get", "/quests/quest");

    expect(response.status).toBe(404);
    expect(bodyOf(response).type).toBe("/problems/not-found");
  });
});

describe("a quest, as an administrator sees it", () => {
  it("shows every puzzle, hint, solution, activation code, and the text reply", async () => {
    await playSome();

    const quest = bodyOf(await as("admin", "get", "/quests/quest"));
    const [entry] = quest.entries;

    expect(quest.visibility).toBe("public");
    expect(quest.textPlayersWithApp).toBe(false);
    expect(entry.textResponse).toBe("reply");
    expect(entry.textResponseConfirmation).toBe("Thanks");
    expect(entry.challenge).toMatchObject({
      message: "Ring the bell",
      expectedResponse: "reply",
      confirmation: "Thanks",
      answeredAt: null,
    });
    // How each stop is defined, the same for every entry.
    expect(quest.template).toBe(false);
    expect(quest).not.toHaveProperty("startCopies");
    expect(
      quest.stops.map((stop: { activationCode: string }) => stop.activationCode)
    ).toEqual(["code-1", "code-2", "code-3"]);
    // Unset values are null, not left out.
    expect(quest.stops[2]).toEqual({
      puzzleName: "third",
      displayName: "THIRD",
      activationCode: "code-3",
      cardWord: null,
      activatesItself: false,
      solutionText: "third solution",
      hints: [expect.anything(), expect.anything()],
    });
    // Each entry has its progress, and what it has earned: the hints it has
    // revealed and the solutions it has found, not the codes or the rest.
    expect(entry.puzzles[0]).toMatchObject({
      status: "completed",
      solutionText: "first solution",
      hints: [],
    });
    expect(entry.puzzles[1]).toMatchObject({
      status: "inProgress",
      hints: [expect.objectContaining({ text: "first hint" })],
    });
    expect(entry.puzzles[1]).not.toHaveProperty("solutionText");
    expect(entry.puzzles[2]).toEqual({
      puzzleName: "third",
      displayName: "THIRD",
      status: "notReached",
      statusDescription: "Unavailable",
      hintsRevealed: 0,
      activationTime: null,
      startTime: null,
      endTime: null,
      skipped: false,
      hints: [],
    });
    expect(entry.rank).toBeNull();
    expect(entry.id).toBe(await entryIdOf("quest"));
    // Named, never by the user's or team's own ID.
    expect(entry.entrant).toEqual({
      kind: "player",
      name: "player",
      displayName: "player",
    });
  });
});

describe("listing quests", () => {
  it("comes a page at a time, with puzzle details", async () => {
    await QuestService.createQuest({
      name: "later",
      displayName: "Later",
      entrants: [{ kind: "user", name: "other" }],
    });

    const first = bodyOf(await as("admin", "get", "/quests?limit=1"));
    const second = bodyOf(
      await as("admin", "get", `/quests?limit=1&after=${first.next}`)
    );

    expect(first.items.map((q: { questName: string }) => q.questName)).toEqual([
      "quest",
    ]);
    expect(first.items[0].entries[0].puzzles[0].displayName).toBe("FIRST");
    expect(first.items[0].entries[0]).toMatchObject({
      textResponse: null,
      textResponseConfirmation: null,
      messages: [],
      challenge: null,
    });
    expect(second).toEqual({
      items: [expect.objectContaining({ questName: "later" })],
      next: null,
    });
  });

  it("is empty when there are no quests", async () => {
    await QuestModel.deleteMany({});

    expect(bodyOf(await as("admin", "get", "/quests"))).toEqual({
      items: [],
      next: null,
    });
  });
});

describe("managing a quest", () => {
  it("creates one, answering with it", async () => {
    const response = await as("admin", "post", "/quests").send({
      questName: "new-quest",
      displayName: "New Quest",
      entrants: [{ kind: "player", name: "other" }],
      puzzles: [{ puzzleName: "first" }],
    });

    expect(response.status).toBe(201);
    expect(response.headers.location).toBe("/api/v1/quests/new-quest");
    expect(bodyOf(response)).toMatchObject({
      questName: "new-quest",
      entries: [
        {
          entrant: { kind: "player", name: "other" },
          status: "notStarted",
          statusDescription: "Not yet started",
          puzzles: [{ puzzleName: "first", status: "notReached" }],
        },
      ],
      stops: [{ puzzleName: "first", activationCode: expect.any(String) }],
    });
  });

  it("refuses one that refers to a puzzle that doesn't exist", async () => {
    const response = await as("admin", "post", "/quests").send({
      questName: "new-quest",
      displayName: "New Quest",
      entrants: [{ kind: "player", name: "other" }],
      puzzles: [{ puzzleName: "nothing" }],
    });

    expect(response.status).toBe(422);
    expect(bodyOf(response)).toMatchObject({
      type: "/problems/invalid-quest",
      detail: "No puzzles found with names: nothing",
    });
  });

  it("can't move a puzzle the players have reached", async () => {
    await playSome();

    const response = await as("admin", "patch", "/quests/quest").send({
      puzzles: [{ puzzleName: "second" }, { puzzleName: "first" }],
    });

    expect(response.status).toBe(409);
    expect(bodyOf(response).type).toBe("/problems/wrong-state");
  });

  it("changes one, answering with it", async () => {
    const response = await as("admin", "patch", "/quests/quest").send({
      displayName: "Renamed",
      entrants: [{ kind: "player", name: "other" }],
    });

    expect(response.status).toBe(200);
    expect(bodyOf(response)).toMatchObject({
      displayName: "Renamed",
      entries: [{ entrant: { kind: "player", name: "other" } }],
    });
  });

  it("keeps the display name when it's left out of a change", async () => {
    const response = await as("admin", "patch", "/quests/quest").send({
      entrants: [{ kind: "player", name: "other" }],
    });

    expect(response.status).toBe(200);
    expect(bodyOf(response)).toMatchObject({
      displayName: "Quest",
      entries: [{ entrant: { kind: "player", name: "other" } }],
    });
    // Stored as it always was.
    const stored = (await QuestModel.findOne({ name: "quest" }).lean())!;
    expect(stored.entries[0].assignee?.kind).toBe("user");
  });

  it("deletes one", async () => {
    expect((await as("admin", "delete", "/quests/quest")).status).toBe(204);
    expect((await as("admin", "get", "/quests/quest")).status).toBe(404);
  });
});

describe("copying a quest", () => {
  const codesOf = (quest: { stops: { activationCode: string }[] }) =>
    quest.stops.map((stop) => stop.activationCode);

  it("makes an unstarted quest of the same stops, for its new entrants", async () => {
    await as("admin", "patch", "/quests/quest").send({
      visibility: "private",
      textPlayersWithApp: true,
      puzzles: [
        { puzzleName: "first", cardWord: "SHOW" },
        { puzzleName: "second" },
        { puzzleName: "third" },
      ],
    });
    await playSome();

    const response = await as("admin", "post", "/quests/quest/copies").send({
      questName: "copy",
      displayName: "Copy",
      entrants: [{ kind: "player", name: "other" }],
    });

    expect(response.status).toBe(201);
    expect(response.headers.location).toBe("/api/v1/quests/copy");
    const copy = bodyOf(response);
    expect(copy).toMatchObject({
      questName: "copy",
      displayName: "Copy",
      visibility: "private",
      textPlayersWithApp: true,
      entries: [
        {
          entrant: { kind: "player", name: "other" },
          status: "notStarted",
          messages: [],
          challenge: null,
        },
      ],
    });
    const [entry] = copy.entries;
    expect(
      copy.stops.map(
        (stop: { puzzleName: string; cardWord: string | null }) => [
          stop.puzzleName,
          stop.cardWord,
        ]
      )
    ).toEqual([
      ["first", "SHOW"],
      ["second", null],
      ["third", null],
    ]);
    // The original's codes, by default, so its printed cards serve both.
    expect(codesOf(copy)).toEqual(["code-1", "code-2", "code-3"]);
    expect(
      entry.puzzles.every(
        (puzzle: { status: string }) => puzzle.status === "notReached"
      )
    ).toBe(true);
    // The puzzle master's challenges, ready to send again.
    expect(
      bodyOf(await as("admin", "get", "/quests/copy/challenges")).challenges
    ).toEqual([expect.objectContaining({ message: "Ring the bell" })]);
    // Nothing of the original's play.
    expect(
      bodyOf(await as("admin", "get", "/quests/copy/events")).items
    ).toEqual([]);
    // The original is as it was.
    const original = bodyOf(await as("admin", "get", "/quests/quest"));
    expect(original.entries[0]).toMatchObject({
      entrant: { name: "player" },
      status: "inProgress",
    });
  });

  it("gives each stop a new activation code when asked", async () => {
    const copy = bodyOf(
      await as("admin", "post", "/quests/quest/copies").send({
        questName: "copy",
        entrants: [{ kind: "player", name: "other" }],
        keepActivationCodes: false,
      })
    );

    const codes = codesOf(copy);
    expect(codes).toHaveLength(3);
    expect(new Set(codes).size).toBe(3);
    expect(codes.some((code) => code.startsWith("code-"))).toBe(false);
    // Left out, the display name is the original's.
    expect(copy.displayName).toBe("Quest");
  });

  it("is a problem for a quest that doesn't exist", async () => {
    const response = await as("admin", "post", "/quests/nothing/copies").send({
      questName: "copy",
      entrants: [{ kind: "player", name: "other" }],
    });

    expect(response.status).toBe(404);
  });

  it("refuses a name another quest has", async () => {
    const response = await as("admin", "post", "/quests/quest/copies").send({
      questName: "quest",
      entrants: [{ kind: "player", name: "other" }],
    });

    expect(bodyOf(response).type).toBe("/problems/already-exists");
  });

  it("refuses entrants that don't exist", async () => {
    const response = await as("admin", "post", "/quests/quest/copies").send({
      questName: "copy",
      entrants: [{ kind: "team", name: "nobody" }],
    });

    expect(response.status).toBe(422);
    expect(bodyOf(response)).toMatchObject({
      type: "/problems/invalid-quest",
      detail: "No team with name nobody found",
    });
    expect(await QuestModel.exists({ name: "copy" })).toBeNull();
  });
});

describe("a stop's card word", () => {
  const words = async () =>
    bodyOf(await as("admin", "get", "/quests/quest")).stops.map(
      (stop: { cardWord: string | null }) => stop.cardWord
    );

  it("is set, kept when left out, and removed when empty", async () => {
    const set = await as("admin", "patch", "/quests/quest").send({
      puzzles: [
        { puzzleName: "first", cardWord: "  SHOW  " },
        { puzzleName: "second", cardWord: "ALL OF US" },
        { puzzleName: "third" },
      ],
    });
    expect(set.status).toBe(200);
    expect(await words()).toEqual(["SHOW", "ALL OF US", null]);

    await as("admin", "patch", "/quests/quest").send({
      puzzles: [
        { puzzleName: "first" },
        { puzzleName: "second", cardWord: "" },
        { puzzleName: "third" },
      ],
    });
    expect(await words()).toEqual(["SHOW", null, null]);
  });

  it("is never shown to the players", async () => {
    await as("admin", "patch", "/quests/quest").send({
      puzzles: ["first", "second", "third"].map((puzzleName) => ({
        puzzleName,
        cardWord: "SECRET",
      })),
    });
    await playSome();

    const response = await as("player", "get", "/quests/quest");

    expect(response.status).toBe(200);
    expect(response.text).not.toContain("SECRET");
  });

  it("is refused when longer than a card can hold", async () => {
    const response = await as("admin", "patch", "/quests/quest").send({
      puzzles: [{ puzzleName: "first", cardWord: "W".repeat(41) }],
    });

    expect(response.status).toBe(400);
  });
});

describe("a stop that activates itself", () => {
  const settings = async () =>
    bodyOf(await as("admin", "get", "/quests/quest")).stops.map(
      (stop: { activatesItself: boolean }) => stop.activatesItself
    );
  const allActivateThemselves = () =>
    as("admin", "patch", "/quests/quest").send({
      puzzles: ["first", "second", "third"].map((puzzleName) => ({
        puzzleName,
        activatesItself: true,
      })),
    });

  it("is set, kept when left out, and cleared", async () => {
    expect(await settings()).toEqual([false, false, false]);

    const set = await as("admin", "patch", "/quests/quest").send({
      puzzles: [
        { puzzleName: "first", activatesItself: true },
        { puzzleName: "second" },
        { puzzleName: "third", activatesItself: true },
      ],
    });
    expect(set.status).toBe(200);
    expect(await settings()).toEqual([true, false, true]);

    await as("admin", "patch", "/quests/quest").send({
      puzzles: [
        { puzzleName: "first" },
        { puzzleName: "second" },
        { puzzleName: "third", activatesItself: false },
      ],
    });
    expect(await settings()).toEqual([true, false, false]);
  });

  it("is in progress for the player as soon as it's reached, with no code", async () => {
    await allActivateThemselves();
    const player = await assigneeIdsOf("player");
    await as("admin", "post", "/quests/quest/start");

    const started = bodyOf(await as("player", "get", "/quests/quest"));
    expect(started.entries[0].puzzles).toEqual([
      expect.objectContaining({ puzzleName: "first", status: "inProgress" }),
    ]);
    // Players aren't told how a stop activates; only that it's in progress.
    expect(started.entries[0].puzzles[0]).not.toHaveProperty("activatesItself");

    await QuestService.finishPuzzle("quest", "first", player, "first");
    const next = bodyOf(await as("player", "get", "/quests/quest"));
    expect(
      next.entries[0].puzzles.map((puzzle: { status: string }) => puzzle.status)
    ).toEqual(["completed", "inProgress"]);
  });

  it("can't be activated with a code", async () => {
    await allActivateThemselves();
    await as("admin", "post", "/quests/quest/start");

    const response = await as(
      "player",
      "post",
      "/quests/quest/puzzles/first/activation"
    ).send({ activationCode: "code-1" });

    expect(response.status).toBe(409);
    expect(bodyOf(response)).toMatchObject({
      type: "/problems/wrong-state",
      detail: "Puzzle first in quest quest is not awaiting activation",
    });
  });

  it("is kept by a copy of the quest", async () => {
    await as("admin", "patch", "/quests/quest").send({
      puzzles: [
        { puzzleName: "first", activatesItself: true },
        { puzzleName: "second" },
        { puzzleName: "third" },
      ],
    });

    const copy = bodyOf(
      await as("admin", "post", "/quests/quest/copies").send({
        questName: "copy",
        entrants: [{ kind: "player", name: "other" }],
      })
    );

    expect(
      copy.stops.map(
        (stop: { activatesItself: boolean }) => stop.activatesItself
      )
    ).toEqual([true, false, false]);
  });

  it("has no activation card, so a quest of only such stops has none", async () => {
    await allActivateThemselves();

    const response = await as("admin", "get", "/quests/quest/qr-cards");

    expect(response.status).toBe(404);
    expect(bodyOf(response)).toMatchObject({
      type: "/problems/not-found",
      detail: "Every stop in this quest activates itself, so it has no cards",
    });
  });
});

describe("running a quest", () => {
  it("starts it, answering with it", async () => {
    const response = await as("admin", "post", "/quests/quest/start");

    expect(response.status).toBe(200);
    expect(bodyOf(response)).toMatchObject({
      entries: [
        {
          statusDescription: "In progress",
          puzzles: [{ statusDescription: "Awaiting activation" }, {}, {}],
        },
      ],
    });
  });

  it("can't start it twice", async () => {
    await as("admin", "post", "/quests/quest/start");

    const response = await as("admin", "post", "/quests/quest/start");

    expect(response.status).toBe(409);
    expect(bodyOf(response).type).toBe("/problems/wrong-state");
  });

  it("resets it", async () => {
    await playSome();

    const response = await as("admin", "post", "/quests/quest/reset");

    expect(bodyOf(response).entries[0].statusDescription).toBe(
      "Not yet started"
    );
  });

  it("is a problem for a quest that doesn't exist", async () => {
    const response = await as("admin", "post", "/quests/nothing/start");

    expect(response.status).toBe(404);
  });
});

describe("a quest's event log", () => {
  it("lists what happened, oldest first, a page at a time", async () => {
    await playSome();
    // The log is written after each action, without waiting.
    await expect
      .poll(() => QuestEventModel.countDocuments({ questName: "quest" }))
      .toBeGreaterThanOrEqual(6);

    const first = bodyOf(
      await as("admin", "get", "/quests/quest/events?limit=2")
    );
    const second = bodyOf(
      await as("admin", "get", `/quests/quest/events?after=${first.next}`)
    );

    const entrant = { kind: "player", name: "player" };
    expect(first.items).toEqual([
      {
        type: "questStarted",
        at: expect.any(String),
        puzzleName: null,
        actor: null,
        actorDeleted: false,
        entrant,
        data: null,
      },
      {
        type: "puzzleStarted",
        puzzleName: "first",
        at: expect.any(String),
        actor: null,
        actorDeleted: false,
        entrant,
        data: null,
      },
    ]);
    expect(second.items.map((event: { type: string }) => event.type)).toEqual([
      "puzzleActivated",
      "puzzleSolved",
      "puzzleStarted",
      "puzzleActivated",
      "hintRevealed",
    ]);
    // The hint's penalty is stored in seconds as timePenalty, and named for
    // its unit here.
    expect(second.items.at(-1).data).toEqual({
      hintIndex: 0,
      timePenaltySeconds: 60,
    });
  });

  it("is a problem for a quest that doesn't exist", async () => {
    const response = await as("admin", "get", "/quests/nothing/events");

    expect(response.status).toBe(404);
  });
});

describe("a run book", () => {
  it("is a PDF, named after the quest", async () => {
    const response = await as("admin", "get", "/quests/quest/run-book").buffer(
      true
    );

    expect(response.status).toBe(200);
    expect(response.type).toBe("application/pdf");
    expect(response.headers["content-disposition"]).toBe(
      "attachment; filename=quest.pdf"
    );
    expect(response.body.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("is a problem for a quest that doesn't exist", async () => {
    const response = await as("admin", "get", "/quests/nothing/run-book");

    expect(response.status).toBe(404);
    expect(bodyOf(response).type).toBe("/problems/not-found");
  });
});

describe("a quest's activation cards", () => {
  it("are a PDF, named after the quest", async () => {
    const response = await as("admin", "get", "/quests/quest/qr-cards").buffer(
      true
    );

    expect(response.status).toBe(200);
    expect(response.type).toBe("application/pdf");
    expect(response.headers["content-disposition"]).toBe(
      "attachment; filename=quest-qr-cards.pdf"
    );
    expect(response.body.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("are a problem for a quest that doesn't exist", async () => {
    const response = await as("admin", "get", "/quests/nothing/qr-cards");

    expect(response.status).toBe(404);
    expect(bodyOf(response).type).toBe("/problems/not-found");
  });
});

describe("an activation QR code", () => {
  it("is a PNG image", async () => {
    const response = await as(
      "admin",
      "get",
      "/quests/quest/puzzles/first/qr-code"
    ).buffer(true);

    expect(response.status).toBe(200);
    expect(response.type).toBe("image/png");
    expect(response.body.subarray(1, 4).toString()).toBe("PNG");
  });

  it("is a problem for a puzzle the quest doesn't have", async () => {
    const response = await as(
      "admin",
      "get",
      "/quests/quest/puzzles/nothing/qr-code"
    );

    expect(response.status).toBe(404);
    expect(bodyOf(response).type).toBe("/problems/not-found");
  });
});

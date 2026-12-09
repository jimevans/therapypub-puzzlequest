// Tests of an administrator skipping and resetting puzzles to rescue the
// players, through the whole application.
import type { Express } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import request from "supertest";
import { startSessions } from "../sessions.js";
import { assigneeIdsOf, withPuzzleNames } from "../references.js";

const { createApp } = await import("../../src/createApp.js");
const { PuzzleModel } = await import("../../src/models/puzzle.model.js");
const { QuestModel, QuestPuzzleStatus, QuestStatus } =
  await import("../../src/models/quest.model.js");
const { AuthorizationLevel, TeamModel, UserModel } =
  await import("../../src/models/user.model.js");
const QuestService = await import("../../src/services/quest.service.js");
const { questEventBus } = await import("../../src/events/questEventBus.js");

let mongoServer: MongoMemoryServer | undefined;
let app: Express;
let sessions: Record<string, string> = {};
let PLAYER: string[] = [];

beforeAll(async () => {
  mongoServer = await startTestDatabase();
  await mongoose.connect(mongoServer.getUri());
  app = createApp();
}, 120000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

beforeEach(async () => {
  await Promise.all([
    UserModel.deleteMany({}),
    TeamModel.deleteMany({}),
    PuzzleModel.deleteMany({}),
    QuestModel.deleteMany({}),
  ]);
  await UserModel.create(
    (["admin", "player"] as const).map((userName) => ({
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
  await PuzzleModel.create([
    {
      name: "riddle",
      displayName: "Riddle",
      // Badly written: "organ" is accepted, though the answer is a piano.
      solutionKeyword: "organ",
      solutionDisplayText: "A piano",
      hints: [{ text: "It makes music", timePenalty: 60 }],
    },
    {
      name: "finale",
      displayName: "Finale",
      solutionKeyword: "done",
      solutionDisplayText: "Done",
    },
  ]);
  await QuestService.createQuest({
    name: "quest",
    displayName: "Quest",
    entrants: [{ kind: "user", name: "player" }],
    puzzles: [{ puzzleName: "riddle" }, { puzzleName: "finale" }],
  });
  PLAYER = await assigneeIdsOf("player");
  await QuestService.startQuest("quest");
  await activate("riddle");
  sessions = await startSessions("admin", "player");
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function activate(puzzleName: string) {
  const quest = await withPuzzleNames(
    (await QuestModel.findOne({ name: "quest" }).lean())!
  );
  const code = quest.puzzles.find(
    (p) => p.puzzleName === puzzleName
  )!.activationCode;
  await QuestService.activatePuzzle("quest", puzzleName, PLAYER, code);
}

function rescue(
  action: "skip" | "reset",
  puzzleName: string,
  body: object = {},
  entrant = "players/player"
) {
  return request(app)
    .post(`/api/v1/quests/quest/${entrant}/puzzles/${puzzleName}/${action}`)
    .set("Authorization", `Bearer ${sessions.admin}`)
    .send(body);
}

async function storedQuest() {
  return (await QuestModel.findOne({ name: "quest" }).lean())!;
}

async function playerView() {
  const response = await request(app)
    .get("/api/v1/quests/quest")
    .set("Authorization", `Bearer ${sessions.player}`);
  return JSON.parse(response.text).entries[0];
}

describe("skipping a puzzle", () => {
  it("completes it at no cost, shows its solution, and starts the next", async () => {
    expect((await rescue("skip", "riddle")).status).toBe(200);

    const quest = await storedQuest();
    expect(quest.entries[0]!.puzzles[0]).toMatchObject({
      status: QuestPuzzleStatus.COMPLETED,
      skipped: true,
    });
    expect(quest.entries[0]!.puzzles[1].status).toBe(
      QuestPuzzleStatus.AWAITING_ACTIVATION
    );
    const view = await playerView();
    expect(view.puzzles[0]).toMatchObject({
      status: "completed",
      skipped: true,
      statusDescription: "Skipped",
      solutionText: "A piano",
    });
    expect(view.progress.penaltyMs).toBe(0);
  });

  it("completes the quest when it is the last puzzle", async () => {
    await rescue("skip", "riddle");

    await rescue("skip", "finale");

    expect((await storedQuest()).entries[0]!.status).toBe(
      QuestStatus.COMPLETED
    );
  });

  it("works while the quest is paused", async () => {
    await QuestService.pauseQuest("quest");

    expect((await rescue("skip", "riddle")).status).toBe(200);
  });

  it("publishes PuzzleSkipped with the admin as the actor", async () => {
    const handler = vi.fn();
    const stop = questEventBus.subscribe(handler);
    try {
      await rescue("skip", "riddle");
    } finally {
      stop();
    }

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: "admin",
        events: [
          expect.objectContaining({ type: "PuzzleSkipped" }),
          expect.objectContaining({ type: "PuzzleStarted" }),
        ],
      })
    );
  });

  it.each([
    [
      "a puzzle already completed",
      "riddle",
      async () => rescue("skip", "riddle"),
      409,
      "Puzzle riddle in quest quest is already completed",
    ],
    [
      "a puzzle not yet reached",
      "finale",
      async () => {},
      404,
      "No puzzle with name finale in quest quest",
    ],
  ])("is refused for %s", async (_, puzzleName, setUp, status, message) => {
    await setUp();

    const response = await rescue("skip", puzzleName);

    expect(response.status).toBe(status);
    expect(JSON.parse(response.text).detail).toBe(message);
  });
});

describe("resetting a puzzle", () => {
  // The badly written puzzle accepts a wrong answer, after the players
  // revealed its hint.
  async function acceptWrongAnswer() {
    await QuestService.getPuzzleHint("quest", "riddle", PLAYER);
    const result = await QuestService.finishPuzzle(
      "quest",
      "riddle",
      PLAYER,
      "organ"
    );
    expect(result.status).toBe("success");
  }

  it("lets the players solve it properly, refunding its hint when asked", async () => {
    await acceptWrongAnswer();
    await QuestService.pauseQuest("quest");
    // The administrator fixes the puzzle while the quest is paused.
    await PuzzleModel.updateOne(
      { name: "riddle" },
      { solutionKeyword: "piano" }
    );

    expect(
      (await rescue("reset", "riddle", { refundHints: true })).status
    ).toBe(200);
    await QuestService.resumeQuest("quest");

    const quest = await storedQuest();
    expect(quest.entries[0]!.puzzles[0]).toMatchObject({
      status: QuestPuzzleStatus.IN_PROGRESS,
      nextHintToDisplay: 1,
      penaltyFreeHints: 1,
    });
    expect(quest.entries[0]!.puzzles[0].endTime).toBeUndefined();
    expect(quest.entries[0]!.puzzles[1]).toMatchObject({
      status: QuestPuzzleStatus.UNAVAILABLE,
    });
    const view = await playerView();
    expect(view.progress.penaltyMs).toBe(0);
    expect(view.puzzles[0].hints).toEqual([
      expect.objectContaining({ text: "It makes music" }),
    ]);

    const wrong = await QuestService.finishPuzzle(
      "quest",
      "riddle",
      PLAYER,
      "organ"
    );
    expect(wrong.statusCode).toBe(406);
    const right = await QuestService.finishPuzzle(
      "quest",
      "riddle",
      PLAYER,
      "piano"
    );
    expect(right.status).toBe("success");
  });

  it("keeps the hint penalties unless asked to refund them", async () => {
    await acceptWrongAnswer();

    await rescue("reset", "riddle");

    expect((await storedQuest()).entries[0]!.puzzles[0].penaltyFreeHints).toBe(
      0
    );
    expect((await playerView()).progress.penaltyMs).toBe(60 * 1000);
  });

  it("reopens a completed quest", async () => {
    await acceptWrongAnswer();
    await activate("finale");
    await QuestService.finishPuzzle("quest", "finale", PLAYER, "done");
    expect((await storedQuest()).entries[0]!.status).toBe(
      QuestStatus.COMPLETED
    );

    await rescue("reset", "finale");

    const quest = await storedQuest();
    expect(quest.entries[0]!.status).toBe(QuestStatus.IN_PROGRESS);
    expect(quest.entries[0]!.puzzles[1].status).toBe(
      QuestPuzzleStatus.IN_PROGRESS
    );
  });

  it("is refused for a puzzle still in progress", async () => {
    const response = await rescue("reset", "riddle");

    expect(response.status).toBe(409);
    expect(JSON.parse(response.text).detail).toBe(
      "Puzzle riddle in quest quest hasn't been completed, so there is nothing to reset"
    );
  });

  it("publishes PuzzleReset with how many hints were refunded", async () => {
    await acceptWrongAnswer();
    const handler = vi.fn();
    const stop = questEventBus.subscribe(handler);
    try {
      await rescue("reset", "riddle", { refundHints: true });
    } finally {
      stop();
    }

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: "admin",
        events: [
          expect.objectContaining({
            type: "PuzzleReset",
            puzzleName: "riddle",
            refundedHints: 1,
          }),
        ],
      })
    );
  });
});

describe("a skipped puzzle, as the players see the quest", () => {
  it("shows as Skipped, with its solution", async () => {
    await rescue("skip", "riddle");

    const response = await request(app)
      .get("/api/v1/quests/quest")
      .set("Authorization", `Bearer ${sessions.player}`);

    expect(response.body.entries[0].puzzles[0]).toMatchObject({
      statusDescription: "Skipped",
      solutionText: "A piano",
    });
  });
});

describe("rescuing one entrant in a quest several play", () => {
  beforeEach(async () => {
    await TeamModel.create({
      teamName: "crew",
      displayName: "Crew",
      joinCode: "crew-code",
      memberIds: [],
    });
    await QuestService.updateQuest({
      name: "quest",
      entrants: [
        { kind: "user", name: "player" },
        { kind: "team", name: "crew" },
      ],
    });
    await QuestService.startQuest("quest");
  });

  it("changes only that entrant's progress", async () => {
    const response = await rescue("skip", "riddle", {}, "teams/crew");

    expect(response.status).toBe(200);
    const [player, crew] = (await storedQuest()).entries;
    expect(crew!.puzzles[0]).toMatchObject({
      status: QuestPuzzleStatus.COMPLETED,
      skipped: true,
    });
    expect(player!.puzzles[0].status).toBe(QuestPuzzleStatus.IN_PROGRESS);
    // The answer is the whole quest, every entry.
    expect(
      JSON.parse(response.text).entries.map(
        (entry: { entrant: { name: string } }) => entry.entrant.name
      )
    ).toEqual(["player", "crew"]);
  });

  it("isn't found for a user or team not playing the quest", async () => {
    for (const entrant of ["teams/nobody", "players/admin"]) {
      const response = await rescue("skip", "riddle", {}, entrant);

      expect(response.status).toBe(404);
      expect(JSON.parse(response.text).type).toBe("/problems/not-found");
    }
  });
});

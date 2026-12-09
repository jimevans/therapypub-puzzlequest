// Tests of quest templates through the v1 API: quests no one plays, which
// players get copies of. A template has no entries, so it's read apart from
// them, and everything that plays, runs, follows or messages a quest refuses
// it.
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { startSessions } from "../sessions.js";

const { createApp } = await import("../../src/createApp.js");
const { PuzzleModel } = await import("../../src/models/puzzle.model.js");
const { QuestModel } = await import("../../src/models/quest.model.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");

let mongoServer: MongoMemoryServer | undefined;
let app: Express;
let sessions: Record<string, string> = {};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await QuestModel.init();
  app = createApp();
}, 120000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

const LEVELS = {
  admin: AuthorizationLevel.ADMIN,
  helper: AuthorizationLevel.STAFF,
  player: AuthorizationLevel.USER,
} as const;
type Role = keyof typeof LEVELS;

beforeEach(async () => {
  await Promise.all([
    UserModel.deleteMany({}),
    PuzzleModel.deleteMany({}),
    QuestModel.deleteMany({}),
  ]);
  await UserModel.create(
    Object.entries(LEVELS).map(([userName, authorizationLevel]) => ({
      userName,
      displayName: userName,
      email: `${userName}@example.com`,
      password: "hash",
      authorizationLevel,
    }))
  );
  await PuzzleModel.create(
    ["welcome", "practice"].map((name) => ({
      name,
      displayName: name.toUpperCase(),
      solutionKeyword: name,
      solutionDisplayText: `${name} solution`,
      hints: [{ text: `${name} hint`, timePenalty: 0 }],
    }))
  );
  sessions = await startSessions("admin", "helper", "player");
  const created = await as("admin", "post", "/quests").send({
    questName: "tutorial",
    displayName: "Learn to Play",
    template: true,
    startCopies: true,
    forNewPlayers: true,
    puzzles: [
      { puzzleName: "welcome", activationCode: "welcome-code" },
      { puzzleName: "practice", activatesItself: true },
    ],
  });
  expect(created.status).toBe(201);
});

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

describe("a template", () => {
  it("is a quest with no entries, its stops and settings", async () => {
    const response = await as("admin", "get", "/quests/tutorial");

    expect(response.status).toBe(200);
    expect(bodyOf(response)).toEqual({
      questName: "tutorial",
      displayName: "Learn to Play",
      visibility: "public",
      textPlayersWithApp: false,
      template: true,
      startCopies: true,
      forNewPlayers: true,
      stops: [
        {
          puzzleName: "welcome",
          displayName: "WELCOME",
          activationCode: "welcome-code",
          cardWord: null,
          activatesItself: false,
          solutionText: "welcome solution",
          hints: [expect.objectContaining({ text: "welcome hint" })],
        },
        expect.objectContaining({
          puzzleName: "practice",
          activationCode: expect.any(String),
          activatesItself: true,
        }),
      ],
      entries: [],
    });
  });

  it("is listed with the other quests", async () => {
    await as("admin", "post", "/quests").send({
      questName: "ordinary",
      displayName: "Ordinary",
      entrants: [{ kind: "player", name: "player" }],
      puzzles: [{ puzzleName: "welcome" }],
    });

    const items = bodyOf(await as("admin", "get", "/quests")).items;

    expect(
      items.map(
        (quest: {
          questName: string;
          template: boolean;
          entries: unknown[];
        }) => [quest.questName, quest.template, quest.entries.length]
      )
    ).toEqual([
      ["tutorial", true, 0],
      ["ordinary", false, 1],
    ]);
  });

  it("can't have entrants", async () => {
    const created = await as("admin", "post", "/quests").send({
      questName: "crowded",
      displayName: "Crowded",
      template: true,
      entrants: [{ kind: "player", name: "player" }],
    });
    expect(created.status).toBe(422);
    expect(bodyOf(created)).toMatchObject({
      type: "/problems/invalid-quest",
      detail:
        "Quest crowded is a template, which no one plays, so it can't have entrants",
    });
    expect(await QuestModel.exists({ name: "crowded" })).toBeNull();

    const changed = await as("admin", "patch", "/quests/tutorial").send({
      entrants: [{ kind: "player", name: "player" }],
    });
    expect(changed.status).toBe(422);
    expect(
      (await QuestModel.findOne({ name: "tutorial" }).lean())!.entries
    ).toEqual([]);
  });

  it("keeps its settings when they're left out of a change, and changes them when given", async () => {
    await as("admin", "patch", "/quests/tutorial")
      .send({ displayName: "How to Play" })
      .expect(200);
    expect(bodyOf(await as("admin", "get", "/quests/tutorial"))).toMatchObject({
      displayName: "How to Play",
      startCopies: true,
      forNewPlayers: true,
    });

    await as("admin", "patch", "/quests/tutorial")
      .send({ forNewPlayers: false })
      .expect(200);
    expect(bodyOf(await as("admin", "get", "/quests/tutorial"))).toMatchObject({
      startCopies: true,
      forNewPlayers: false,
    });
  });

  it("becomes an ordinary quest only with entrants, losing its settings", async () => {
    const alone = await as("admin", "patch", "/quests/tutorial").send({
      template: false,
    });
    expect(alone.status).toBe(422);

    const changed = await as("admin", "patch", "/quests/tutorial").send({
      template: false,
      entrants: [{ kind: "player", name: "player" }],
    });
    expect(changed.status).toBe(200);
    const quest = bodyOf(changed);
    expect(quest.template).toBe(false);
    expect(quest).not.toHaveProperty("startCopies");
    expect(quest.entries).toHaveLength(1);
    const stored = (await QuestModel.findOne({ name: "tutorial" }).lean())!;
    expect(stored.startCopies).toBe(false);
    expect(stored.forNewPlayers).toBe(false);
  });

  it("can be made from an ordinary quest once no one plays it", async () => {
    await as("admin", "post", "/quests")
      .send({
        questName: "ordinary",
        displayName: "Ordinary",
        entrants: [{ kind: "player", name: "player" }],
        puzzles: [{ puzzleName: "welcome" }],
      })
      .expect(201);

    const withPlayers = await as("admin", "patch", "/quests/ordinary").send({
      template: true,
    });
    expect(withPlayers.status).toBe(422);

    const changed = await as("admin", "patch", "/quests/ordinary").send({
      template: true,
      startCopies: true,
      entrants: [],
    });
    expect(changed.status).toBe(200);
    expect(bodyOf(changed)).toMatchObject({
      template: true,
      startCopies: true,
      forNewPlayers: false,
      entries: [],
    });
  });

  it("is refused to everything that plays or runs a quest", async () => {
    for (const action of ["start", "reset", "pause", "resume"]) {
      const response = await as("admin", "post", `/quests/tutorial/${action}`);

      expect(response.status).toBe(409);
      expect(bodyOf(response)).toMatchObject({
        type: "/problems/wrong-state",
        detail: "Quest tutorial is a template, which isn't played",
      });
    }
    const message = await as(
      "admin",
      "post",
      "/quests/tutorial/text-messages"
    ).send({ message: "Hello" });
    expect(message.status).toBe(409);
    expect(bodyOf(message).detail).toBe(
      "Quest tutorial is a template, which isn't played"
    );
  });

  it("isn't found by players, staff, or anyone following quests", async () => {
    for (const [role, path] of [
      ["player", "/quests/tutorial"],
      ["player", "/quests/tutorial/puzzles/welcome"],
      ["helper", "/quests/tutorial/staff-view"],
      ["admin", "/quests/tutorial/staff-view"],
      ["helper", "/quests/tutorial/spectator-view"],
      ["admin", "/quests/tutorial/share-links"],
    ] as const) {
      const response = await as(role, "get", path);
      expect(response.status, `${role} ${path}`).toBe(404);
    }
    expect(bodyOf(await as("helper", "get", "/staff/quests")).items).toEqual(
      []
    );
  });

  it("has cards to print for the stops that need a code", async () => {
    const response = await as("admin", "get", "/quests/tutorial/qr-cards");

    expect(response.status).toBe(200);
    expect(response.type).toBe("application/pdf");
  });

  it("copies to an ordinary quest for the entrants given", async () => {
    const response = await as("admin", "post", "/quests/tutorial/copies").send({
      questName: "copy",
      entrants: [{ kind: "player", name: "player" }],
    });

    expect(response.status).toBe(201);
    expect(bodyOf(response)).toMatchObject({
      questName: "copy",
      template: false,
      entries: [{ entrant: { name: "player" }, status: "notStarted" }],
      stops: [
        { puzzleName: "welcome", activationCode: "welcome-code" },
        { puzzleName: "practice", activatesItself: true },
      ],
    });
  });
});

describe("an ordinary quest", () => {
  it("ignores a template's settings", async () => {
    await as("admin", "post", "/quests")
      .send({
        questName: "ordinary",
        displayName: "Ordinary",
        startCopies: true,
        forNewPlayers: true,
        entrants: [{ kind: "player", name: "player" }],
      })
      .expect(201);

    const quest = bodyOf(await as("admin", "get", "/quests/ordinary"));

    expect(quest.template).toBe(false);
    expect(quest).not.toHaveProperty("forNewPlayers");
    const stored = (await QuestModel.findOne({ name: "ordinary" }).lean())!;
    expect(stored.forNewPlayers).toBe(false);
  });
});

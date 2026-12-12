// Tests of quest templates through the v1 API: quests no one plays, which
// players get copies of. A template has no entries, so it's read apart from
// them, and everything that plays, runs, follows or messages a quest refuses
// it.
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import request from "supertest";
import { recordLogs } from "../logs.js";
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
  mongoServer = await startTestDatabase();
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
      fromTemplate: null,
      startCopies: true,
      startedBy: "copy",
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
    // Its players are started by staff, as it can't start when copied.
    expect(quest.startedBy).toBe("staff");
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
    expect(quest.startedBy).toBe("staff");
    const stored = (await QuestModel.findOne({ name: "ordinary" }).lean())!;
    expect(stored.forNewPlayers).toBe(false);
  });
});

describe("how a quest starts", () => {
  /**
   * Makes a quest, as the administrator.
   * @param questName its name
   * @param fields its settings
   * @returns the response
   */
  function make(questName: string, fields: Record<string, unknown>) {
    return as("admin", "post", "/quests").send({
      questName,
      displayName: questName,
      puzzles: [{ puzzleName: "welcome" }],
      ...fields,
    });
  }

  it("is by staff for a new quest, unless it says otherwise", async () => {
    const staff = await make("event", {
      entrants: [{ kind: "player", name: "player" }],
    });
    expect(bodyOf(staff)).toMatchObject({ startedBy: "staff" });

    const call = await make("phoned", {
      entrants: [{ kind: "player", name: "player" }],
      startedBy: "phone",
    });
    expect(bodyOf(call)).toMatchObject({ startedBy: "phone" });

    const changed = await as("admin", "patch", "/quests/phoned").send({
      startedBy: "staff",
    });
    expect(bodyOf(changed)).toMatchObject({ startedBy: "staff" });
  });

  it("is never when copied for a quest that isn't a template", async () => {
    const refused = await make("event", {
      entrants: [{ kind: "player", name: "player" }],
      startedBy: "copy",
    });

    expect(refused.status).toBe(422);
    expect(bodyOf(refused)).toMatchObject({
      type: "/problems/invalid-quest",
      detail:
        "Quest event isn't a template, so it can't start as soon as it's copied",
    });
    expect(await QuestModel.exists({ name: "event" })).toBeNull();
  });

  it("is read from startCopies on a template made before quests said", async () => {
    await QuestModel.updateOne(
      { name: "tutorial" },
      { $unset: { startedBy: 1 } }
    );

    expect(bodyOf(await as("admin", "get", "/quests/tutorial"))).toMatchObject({
      startCopies: true,
      startedBy: "copy",
    });
    await as("admin", "post", "/quests/tutorial/assignments")
      .send({ players: ["player"] })
      .expect(200);
    expect(
      bodyOf(await as("admin", "get", "/quests/tutorial-player"))
    ).toMatchObject({
      startedBy: "staff",
      entries: [expect.objectContaining({ status: "inProgress" })],
    });
  });

  it("follows startCopies, unless startedBy is given too", async () => {
    const off = await as("admin", "patch", "/quests/tutorial").send({
      startCopies: false,
    });
    expect(bodyOf(off)).toMatchObject({
      startCopies: false,
      startedBy: "staff",
    });

    const both = await as("admin", "patch", "/quests/tutorial").send({
      startCopies: true,
      startedBy: "phone",
    });
    expect(bodyOf(both)).toMatchObject({
      startCopies: false,
      startedBy: "phone",
    });
  });

  it("is kept by a copy of an ordinary quest", async () => {
    await make("phoned", {
      entrants: [{ kind: "player", name: "player" }],
      startedBy: "phone",
    }).expect(201);

    const copied = await as("admin", "post", "/quests/phoned/copies").send({
      questName: "phoned-again",
      entrants: [{ kind: "player", name: "player" }],
    });

    expect(copied.status).toBe(201);
    expect(
      bodyOf(await as("admin", "get", "/quests/phoned-again"))
    ).toMatchObject({ startedBy: "phone" });
  });

  it("passes from a template to its copies", async () => {
    await make("walk", { template: true, startedBy: "phone" }).expect(201);

    await as("admin", "post", "/quests/walk/assignments")
      .send({ players: ["player"] })
      .expect(200);

    expect(
      bodyOf(await as("admin", "get", "/quests/walk-player"))
    ).toMatchObject({
      startedBy: "phone",
      entries: [expect.objectContaining({ status: "notStarted" })],
    });
  });
});

describe("giving a template to players", () => {
  function give(players: string[], template = "tutorial") {
    return as("admin", "post", `/quests/${template}/assignments`).send({
      players,
    });
  }

  it("makes each player their own copy, started at once if the template says so", async () => {
    await UserModel.create({
      userName: "pat",
      displayName: "Pat",
      email: "pat@example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.USER,
    });

    const response = await give(["player", "pat"]);

    expect(response.status).toBe(200);
    expect(bodyOf(response)).toEqual({
      given: [
        { player: "player", questName: "tutorial-player" },
        { player: "pat", questName: "tutorial-pat" },
      ],
      alreadyHad: [],
    });
    const copy = bodyOf(await as("admin", "get", "/quests/tutorial-pat"));
    expect(copy).toMatchObject({
      displayName: "Learn to Play",
      template: false,
      fromTemplate: "tutorial",
      stops: [
        { puzzleName: "welcome", activationCode: "welcome-code" },
        { puzzleName: "practice", activatesItself: true },
      ],
      entries: [
        {
          entrant: { kind: "player", name: "pat" },
          status: "inProgress",
          puzzles: [{ status: "awaitingActivation" }, { status: "notReached" }],
        },
      ],
    });
    // The player sees it, as any quest of theirs.
    const players = bodyOf(
      await as("player", "get", "/quests/tutorial-player")
    );
    expect(players.entries[0].status).toBe("inProgress");
    expect(players).not.toHaveProperty("fromTemplate");
  });

  it("names each copy for the player as kept, whatever case they're given in", async () => {
    const response = await give(["Player"]);

    expect(bodyOf(response)).toEqual({
      given: [{ player: "player", questName: "tutorial-player" }],
      alreadyHad: [],
    });
    expect(
      bodyOf(await give(["PLAYER"])).alreadyHad.map(
        (copy: { questName: string }) => copy.questName
      )
    ).toEqual(["tutorial-player"]);
  });

  it("leaves copies waiting to be started when the template says so", async () => {
    await as("admin", "patch", "/quests/tutorial")
      .send({ startCopies: false })
      .expect(200);

    await give(["player"]).expect(200);

    const copy = bodyOf(await as("admin", "get", "/quests/tutorial-player"));
    expect(copy.entries[0].status).toBe("notStarted");
  });

  it("gives a player who already has a copy no other", async () => {
    await give(["player"]).expect(200);
    await QuestModel.updateOne(
      { name: "tutorial-player" },
      { displayName: "Kept" }
    );

    const again = await give(["player", "player"]);

    expect(bodyOf(again)).toEqual({
      given: [],
      alreadyHad: [{ player: "player", questName: "tutorial-player" }],
    });
    expect(await QuestModel.countDocuments({ fromTemplate: "tutorial" })).toBe(
      1
    );
    const kept = (await QuestModel.findOne({
      name: "tutorial-player",
    }).lean())!;
    expect(kept.displayName).toBe("Kept");
  });

  it("gives each player one copy when asked twice at once", async () => {
    const responses = await Promise.all([give(["player"]), give(["player"])]);

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(
      responses.flatMap((response) => bodyOf(response).given)
    ).toHaveLength(1);
    expect(await QuestModel.countDocuments({ fromTemplate: "tutorial" })).toBe(
      1
    );
  });

  it("refuses a quest that isn't a template, or players who don't exist", async () => {
    await as("admin", "post", "/quests")
      .send({
        questName: "ordinary",
        displayName: "Ordinary",
        entrants: [{ kind: "player", name: "player" }],
      })
      .expect(201);

    const ordinary = await give(["player"], "ordinary");
    expect(ordinary.status).toBe(409);
    expect(bodyOf(ordinary).detail).toBe(
      "Quest ordinary isn't a template, so it can't be given to players"
    );
    expect((await give(["player"], "nothing")).status).toBe(404);
    const nobody = await give(["player", "nobody"]);
    expect(nobody.status).toBe(422);
    expect(await QuestModel.countDocuments({ fromTemplate: "tutorial" })).toBe(
      0
    );
    expect((await give([])).status).toBe(400);
  });

  it("refuses when a quest that isn't the player's copy has its copy's name", async () => {
    await as("admin", "post", "/quests")
      .send({
        questName: "tutorial-player",
        displayName: "Someone else's",
        entrants: [{ kind: "player", name: "helper" }],
      })
      .expect(201);

    const response = await give(["player"]);

    expect(response.status).toBe(409);
    expect(bodyOf(response)).toMatchObject({
      type: "/problems/already-exists",
      detail:
        "Quest tutorial-player already exists, and isn't player's copy of tutorial",
    });
  });

  it("isn't for players", async () => {
    const response = await as(
      "player",
      "post",
      "/quests/tutorial/assignments"
    ).send({ players: ["player"] });

    expect(response.status).toBe(403);
  });
});

describe("signing up", () => {
  function signUp(userName: string) {
    return request(app).post("/api/v1/users").send({
      userName,
      displayName: "Newcomer",
      email: "newcomer@example.com",
      password: "a long enough password",
    });
  }

  async function addTemplate(
    questName: string,
    settings: { startCopies?: boolean; forNewPlayers?: boolean }
  ) {
    await as("admin", "post", "/quests")
      .send({
        questName,
        displayName: questName,
        template: true,
        ...settings,
        puzzles: [{ puzzleName: "welcome", activationCode: "code" }],
      })
      .expect(201);
  }

  async function copiesOf(userName: string) {
    return (
      await QuestModel.find(
        { "entries.assignee.id": (await UserModel.findOne({ userName }))?._id },
        { name: 1, fromTemplate: 1 }
      )
        .sort({ name: 1 })
        .lean()
    ).map(({ name, fromTemplate }) => ({ name, fromTemplate }));
  }

  it("gives a new player a copy of each template for new players, started as each says", async () => {
    await addTemplate("basics", { forNewPlayers: true });
    await addTemplate("advanced", { startCopies: true });

    const response = await signUp("newcomer");

    expect(response.status).toBe(201);
    expect(await copiesOf("newcomer")).toEqual([
      { name: "basics-newcomer", fromTemplate: "basics" },
      { name: "tutorial-newcomer", fromTemplate: "tutorial" },
    ]);
    const started = bodyOf(
      await as("admin", "get", "/quests/tutorial-newcomer")
    );
    expect(started.entries[0].status).toBe("inProgress");
    const waiting = bodyOf(await as("admin", "get", "/quests/basics-newcomer"));
    expect(waiting.entries[0].status).toBe("notStarted");
  });

  it("names the copy for the user name as it's kept, in lower case", async () => {
    const response = await signUp("NewComer");

    expect(response.status).toBe(201);
    expect(bodyOf(response).userName).toBe("newcomer");
    expect(response.headers.location).toBe("/api/v1/users/newcomer");
    expect(await copiesOf("newcomer")).toEqual([
      { name: "tutorial-newcomer", fromTemplate: "tutorial" },
    ]);
  });

  it("gives staff and administrators an administrator creates no copies", async () => {
    for (const role of ["staff", "admin"]) {
      await as("admin", "post", "/users")
        .send({
          userName: `new-${role}`,
          displayName: role,
          email: `new-${role}@example.com`,
          password: "a long enough password",
          role,
        })
        .expect(201);
      expect(await copiesOf(`new-${role}`)).toEqual([]);
    }
  });

  it("still signs the player up when a copy can't be made, giving the rest and logging why", async () => {
    await addTemplate("basics", { forNewPlayers: true });
    // The copy's name is taken by a quest that isn't a copy.
    await as("admin", "post", "/quests")
      .send({
        questName: "basics-newcomer",
        displayName: "Someone else's",
        entrants: [{ kind: "player", name: "helper" }],
      })
      .expect(201);
    const logs = recordLogs();

    const response = await signUp("newcomer");

    expect(response.status).toBe(201);
    expect(await copiesOf("newcomer")).toEqual([
      { name: "tutorial-newcomer", fromTemplate: "tutorial" },
    ]);
    const failures = logs.filter(
      (entry) => entry.event === "new-player-copy-failed"
    );
    expect(failures).toEqual([
      expect.objectContaining({
        level: "error",
        template: "basics",
        reason: "already-exists",
      }),
    ]);
    expect(JSON.stringify(failures)).not.toContain("newcomer");
  });
});

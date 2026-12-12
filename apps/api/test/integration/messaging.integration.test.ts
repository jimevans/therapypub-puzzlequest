// Twilio messaging endpoints, exercised over HTTP through createApp(). The
// incoming webhooks receive the form-encoded fields Twilio sends and answer
// with TwiML. Outgoing texts use the real Twilio client; only its HTTP request
// to the Twilio API is intercepted.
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
import { recordLogs } from "../logs.js";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import request from "supertest";
import { startSessions } from "../sessions.js";
import { entryIdOf, userIdsOf } from "../references.js";
import Twilio from "twilio";

const { config } = await import("../../src/config.js");
const { createApp } = await import("../../src/createApp.js");
const { PuzzleModel } = await import("../../src/models/puzzle.model.js");
const { QuestModel, QuestStatus } =
  await import("../../src/models/quest.model.js");
const { AuthorizationLevel, TeamModel, UserModel } =
  await import("../../src/models/user.model.js");
const QuestService = await import("../../src/services/quest.service.js");
const ChallengeService =
  await import("../../src/services/challenge.service.js");

const ACCOUNT_SID = `AC${"0".repeat(32)}`;
const MESSAGING_SERVICE_SID = `MG${"1".repeat(32)}`;
const AUTH_TOKEN = "auth-token";
const BASE_URL = "https://questoffscreen.example";

let mongoServer: MongoMemoryServer | undefined;
let app: Express;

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
  vi.clearAllMocks();
  // Needed to check the signatures on incoming webhooks.
  config.PQ_TWILIO_AUTH_TOKEN = AUTH_TOKEN;
  config.PQ_BASE_URL = BASE_URL;
  await Promise.all([
    UserModel.deleteMany({}),
    TeamModel.deleteMany({}),
    PuzzleModel.deleteMany({}),
    QuestModel.deleteMany({}),
  ]);
  await UserModel.create([
    user("player", "+15551230001", { sms: true }),
    user("teammate", "+15551230002", { sms: true }),
    user("quiet", "+15551230003", { sms: false }),
    user("admin", "+15559990000", {
      authorizationLevel: AuthorizationLevel.ADMIN,
    }),
  ]);
  await TeamModel.create({
    teamName: "team-a",
    displayName: "Team A",
    joinCode: "join",
    memberIds: await userIdsOf("teammate", "quiet"),
  });
  await PuzzleModel.create({
    name: "colors",
    displayName: "Colors",
    solutionKeyword: "red",
    solutionDisplayText: "Red",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  config.PQ_TWILIO_AUTH_TOKEN = undefined;
  config.PQ_BASE_URL = undefined;
});

function user(
  userName: string,
  phone: string,
  {
    sms = false,
    authorizationLevel,
  }: { sms?: boolean; authorizationLevel?: number } = {}
) {
  return {
    userName,
    displayName: userName,
    email: `${userName}@example.com`,
    phone,
    sms,
    password: "hash",
    authorizationLevel: authorizationLevel ?? AuthorizationLevel.USER,
  };
}

async function createQuest(
  name: string,
  assigneeName: string,
  kind: "user" | "team" = assigneeName.startsWith("team") ? "team" : "user",
  startedBy?: "staff" | "phone"
): Promise<void> {
  const result = await QuestService.createQuest({
    name,
    entrants: [{ kind, name: assigneeName }],
    puzzles: [{ puzzleName: "colors" }],
    ...(startedBy ? { startedBy } : {}),
  });
  expect(result.status).toBe("success");
}

async function smsOf(userName: string) {
  return (await UserModel.findOne({ userName }).lean())!.sms;
}

async function storedQuest(name: string) {
  return (await QuestModel.findOne({ name }).lean())!;
}

/**
 * Sends an entry a challenge, as the console does, without texting anyone.
 * @param questName the quest
 * @param entryId the entry
 * @param answer the answer's keywords
 * @param confirmation what a right answer shows
 */
async function setChallenge(
  questName: string,
  entryId: string,
  answer: string,
  confirmation: string
) {
  const kept = await ChallengeService.keepChallenge(questName, {
    message: "Say the word",
    answer,
    confirmation,
  });
  if (kept.status === "error") {
    throw new Error(kept.message);
  }
  await ChallengeService.recordMessage(
    questName,
    entryId,
    "Say the word",
    kept.data
  );
}

/**
 * Posts form fields to a webhook as Twilio does, signed with the account's
 * auth token over the public URL.
 * @param path the webhook path
 * @param fields the form fields
 * @param signature the signature to send instead of a valid one
 * @returns the request
 */
function sendWebhook(
  path: string,
  fields: Record<string, string>,
  signature = Twilio.getExpectedTwilioSignature(
    AUTH_TOKEN,
    `${BASE_URL}${path}`,
    fields
  )
): request.Test {
  return request(app)
    .post(path)
    .type("form")
    .set("X-Twilio-Signature", signature)
    .send(fields);
}

describe("Twilio webhook signatures", () => {
  const webhooks = [
    ["/api/v1/webhooks/twilio/voice", { From: "+15551230001" }],
    [
      "/api/v1/webhooks/twilio/messages",
      { From: "+15551230001", Body: "Ready" },
    ],
  ] as const;

  beforeEach(async () => {
    await createQuest("player-quest", "player");
  });

  it.each(webhooks)(
    "%s accepts a request signed by Twilio",
    async (path, fields) => {
      const response = await sendWebhook(path, fields);

      expect(response.status).toBe(200);
    }
  );

  it.each(webhooks)("%s rejects an unsigned request", async (path, fields) => {
    const logs = recordLogs();
    const response = await request(app).post(path).type("form").send(fields);

    expect(response.status).toBe(403);
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        event: "webhook-refused",
        reason: "bad-signature",
      })
    );
    // Not the caller's number.
    expect(JSON.stringify(logs)).not.toContain(fields.From);
    // A bare refusal, which tells the sender nothing.
    expect(response.text).toBe("Forbidden");
    // A forged call must not start the caller's quests.
    expect((await storedQuest("player-quest")).entries[0]!.status).toBe(
      QuestStatus.NOT_STARTED
    );
  });

  it.each(webhooks)(
    "%s rejects a request signed with another auth token",
    async (path, fields) => {
      const signature = Twilio.getExpectedTwilioSignature(
        "another-token",
        `${BASE_URL}${path}`,
        fields
      );

      const response = await sendWebhook(path, fields, signature);

      expect(response.status).toBe(403);
    }
  );

  it.each(webhooks)(
    "%s rejects a request whose fields were changed after signing",
    async (path, fields) => {
      const signature = Twilio.getExpectedTwilioSignature(
        AUTH_TOKEN,
        `${BASE_URL}${path}`,
        fields
      );

      const response = await request(app)
        .post(path)
        .type("form")
        .set("X-Twilio-Signature", signature)
        .send({ ...fields, From: "+15551230002" });

      expect(response.status).toBe(403);
    }
  );

  it.each(webhooks)(
    "%s rejects every request when the auth token is not configured",
    async (path, fields) => {
      const signature = Twilio.getExpectedTwilioSignature(
        AUTH_TOKEN,
        `${BASE_URL}${path}`,
        fields
      );
      config.PQ_TWILIO_AUTH_TOKEN = undefined;

      const response = await sendWebhook(path, fields, signature);

      expect(response.status).toBe(403);
    }
  );
});

describe("POST /api/v1/webhooks/twilio/voice", () => {
  function call(from?: string): request.Test {
    return sendWebhook(
      "/api/v1/webhooks/twilio/voice",
      from === undefined ? {} : { From: from }
    );
  }

  it("greets a known caller and starts their quests that are waiting", async () => {
    await createQuest("player-quest", "player", undefined, "phone");
    await createQuest("team-quest", "team-a", undefined, "phone");
    await createQuest("running-quest", "player", undefined, "phone");
    await QuestService.startQuest("running-quest");

    const response = await call("+15551230001");

    expect(response.status).toBe(200);
    expect(response.type).toBe("text/xml");
    expect(response.text).toMatch(
      /^<\?xml version="1.0" encoding="UTF-8"\?><Response><Say voice="Polly.Emma" language="en-GB">Congratulations! You have reached the puzzle master. Your quest starts now\./
    );
    expect(response.text).toContain(
      "Sign in to play dot quest off screen dot com, or to the Quest Offscreen mobile app"
    );
    // Started before the caller is told so.
    expect((await storedQuest("player-quest")).entries[0]!.status).toBe(
      QuestStatus.IN_PROGRESS
    );
    expect((await storedQuest("team-quest")).entries[0]!.status).toBe(
      QuestStatus.NOT_STARTED
    );
  });

  it("starts a team's quest when a member calls", async () => {
    await createQuest("team-quest", "team-a", undefined, "phone");

    await call("+15551230002");

    expect((await storedQuest("team-quest")).entries[0]!.status).toBe(
      QuestStatus.IN_PROGRESS
    );
  });

  it("starts only the caller's own entry in a quest several play", async () => {
    await QuestService.createQuest({
      name: "race",
      entrants: [
        { kind: "team", name: "team-a" },
        { kind: "user", name: "player" },
      ],
      puzzles: [{ puzzleName: "colors" }],
      startedBy: "phone",
    });

    await call("+15551230001");

    expect((await storedQuest("race")).entries[1]!.status).toBe(
      QuestStatus.IN_PROGRESS
    );
    expect((await storedQuest("race")).entries[0]!.status).toBe(
      QuestStatus.NOT_STARTED
    );
  });

  it("leaves quests that staff start for staff, including those made before quests said", async () => {
    await createQuest("staff-quest", "player", undefined, "staff");
    // Made before quests said how they start: started by staff.
    await createQuest("older-quest", "player");
    await QuestModel.updateOne(
      { name: "older-quest" },
      { $unset: { startedBy: 1 } }
    );

    const response = await call("+15551230001");

    expect(response.text).toContain(
      "The puzzle master says you have no quests waiting to start."
    );
    for (const name of ["staff-quest", "older-quest"]) {
      expect((await storedQuest(name)).entries[0]!.status).toBe(
        QuestStatus.NOT_STARTED
      );
    }
  });

  it("starts only the quests started by phone, of those waiting", async () => {
    await createQuest("staff-quest", "player", undefined, "staff");
    await createQuest("phone-quest", "player", undefined, "phone");

    const response = await call("+15551230001");

    expect(response.text).toContain("Your quest starts now.");
    expect((await storedQuest("phone-quest")).entries[0]!.status).toBe(
      QuestStatus.IN_PROGRESS
    );
    expect((await storedQuest("staff-quest")).entries[0]!.status).toBe(
      QuestStatus.NOT_STARTED
    );
  });

  it("tells a known caller with no waiting quests so", async () => {
    const response = await call("+15551230001");

    expect(response.text).toContain(
      "The puzzle master says you have no quests waiting to start."
    );
  });

  it("rejects calls from unknown numbers", async () => {
    const response = await call("+15550000000");

    expect(response.text).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="rejected"/></Response>'
    );
  });

  it.each([
    ["no number", ""],
    ["the word Twilio sends", "anonymous"],
    ["the word, capitalized", "Anonymous"],
    ["the keypad digits for ANONYMOUS", "+266696687"],
    ["the keypad digits for RESTRICTED", "+7378742833"],
  ])(
    "asks callers with a hidden number (%s) to contact an administrator",
    async (_, from) => {
      await createQuest("player-quest", "player", undefined, "phone");

      const response = await call(from);

      expect(response.text).toContain("you have hidden your phone number");
      expect((await storedQuest("player-quest")).entries[0]!.status).toBe(
        QuestStatus.NOT_STARTED
      );
    }
  );

  it("asks the caller to try again when no quest could start, logging why", async () => {
    // A quest with no stops can't start.
    expect(
      (
        await QuestService.createQuest({
          name: "empty-quest",
          entrants: [{ kind: "user", name: "player" }],
          puzzles: [],
          startedBy: "phone",
        })
      ).status
    ).toBe("success");
    const logs = recordLogs();

    const response = await call("+15551230001");

    expect(response.status).toBe(200);
    expect(response.text).toContain(
      "The puzzle master couldn't start your quest just now."
    );
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "call-start-failed",
        questName: "empty-quest",
        reason: "wrong-state",
      })
    );
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "call-answered",
        started: 0,
        failed: 1,
      })
    );
  });

  it("still starts the quests that can start when another can't", async () => {
    await QuestService.createQuest({
      name: "empty-quest",
      entrants: [{ kind: "user", name: "player" }],
      puzzles: [],
      startedBy: "phone",
    });
    await createQuest("player-quest", "player", undefined, "phone");
    const logs = recordLogs();

    const response = await call("+15551230001");

    expect(response.text).toContain("Your quest starts now.");
    expect((await storedQuest("player-quest")).entries[0]!.status).toBe(
      QuestStatus.IN_PROGRESS
    );
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "call-start-failed",
        questName: "empty-quest",
      })
    );
  });

  it("asks the caller to try again when the database fails, logging why", async () => {
    await createQuest("player-quest", "player", undefined, "phone");
    const logs = recordLogs();
    vi.spyOn(UserModel, "find").mockRejectedValueOnce(
      new Error("the database is down")
    );

    const response = await call("+15551230001");

    expect(response.status).toBe(200);
    expect(response.text).toContain(
      "The puzzle master couldn't start your quest just now."
    );
    expect(logs).toContainEqual(
      expect.objectContaining({ level: "error", event: "call-failed" })
    );
    expect((await storedQuest("player-quest")).entries[0]!.status).toBe(
      QuestStatus.NOT_STARTED
    );
  });

  it("logs no caller's number", async () => {
    await createQuest("player-quest", "player", undefined, "phone");
    const logs = recordLogs();

    await call("+15551230001");

    expect(JSON.stringify(logs)).not.toContain("5551230001");
  });
});

describe("starting quests by text", () => {
  function text(from: string, body: string): request.Test {
    return sendWebhook("/api/v1/webhooks/twilio/messages", {
      From: from,
      Body: body,
    });
  }

  it("starts the sender's quests that wait to start by phone, whatever the text, and says so", async () => {
    await createQuest("player-quest", "player", undefined, "phone");
    await createQuest("team-quest", "team-a", undefined, "phone");
    const logs = recordLogs();

    const response = await text("+15551230002", "hello?");

    expect(response.text).toContain("Your quest starts now!");
    expect(response.text).toContain("Reply 'STOP' to unsubscribe");
    expect((await storedQuest("team-quest")).entries[0]!.status).toBe(
      QuestStatus.IN_PROGRESS
    );
    expect(logs).toContainEqual(
      expect.objectContaining({ event: "text-started", started: 1, failed: 0 })
    );
  });

  it("leaves quests that staff start, and answers the text as before", async () => {
    await createQuest("staff-quest", "player", undefined, "staff");

    const response = await text("+15551230001", "hello?");

    expect(response.text).toContain(
      "The puzzle master is not expecting to hear from you at this time."
    );
    expect((await storedQuest("staff-quest")).entries[0]!.status).toBe(
      QuestStatus.NOT_STARTED
    );
  });

  it("doesn't start anything for STOP, START or HELP", async () => {
    await createQuest("player-quest", "player", undefined, "phone");

    for (const word of ["HELP", "STOP", "START"]) {
      await text("+15551230001", word);
    }

    expect((await storedQuest("player-quest")).entries[0]!.status).toBe(
      QuestStatus.NOT_STARTED
    );
  });

  it("asks the sender to try again when no quest could start, logging why", async () => {
    // A quest with no stops can't start.
    await QuestService.createQuest({
      name: "empty-quest",
      entrants: [{ kind: "user", name: "player" }],
      puzzles: [],
      startedBy: "phone",
    });
    const logs = recordLogs();

    const response = await text("+15551230001", "go");

    expect(response.text).toContain(
      "The puzzle master couldn't start your quest just now."
    );
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "text-start-failed",
        questName: "empty-quest",
      })
    );
  });
});

describe("POST /api/v1/webhooks/twilio/messages", () => {
  function text(from: string, body: string): request.Test {
    return sendWebhook("/api/v1/webhooks/twilio/messages", {
      From: from,
      Body: body,
    });
  }

  beforeEach(async () => {
    await createQuest("player-quest", "player");
    await QuestService.startQuest("player-quest");
    await setChallenge(
      "player-quest",
      await entryIdOf("player-quest"),
      "Ready",
      "Your next clue is under the mat."
    );
  });

  it("confirms an answer containing the keywords, once", async () => {
    const response = await text("+15551230001", "  I think we're READY! ");

    expect(response.status).toBe(200);
    expect(response.type).toBe("text/xml");
    expect(response.text).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Message>From Quest Offscreen by The PuzzleQuest Game\n\nYour next clue is under the mat.\n\nReply \'STOP\' to unsubscribe</Message></Response>'
    );
    expect(
      (await storedQuest("player-quest")).entries[0]!.challenge
    ).toMatchObject({
      answeredAt: expect.any(Date),
      answeredVia: "sms",
      answeredBy: (await userIdsOf("player"))[0],
    });
  });

  it("tells the player when the reply is wrong, and keeps waiting", async () => {
    const response = await text("+15551230001", "not yet");

    expect(response.text).toContain("Your response was incorrect.");
    expect(
      (await storedQuest("player-quest")).entries[0]!.challenge?.answeredAt
    ).toBeUndefined();
  });

  it("tells a player with no expected reply that none is expected", async () => {
    await text("+15551230001", "ready");

    const response = await text("+15551230001", "ready");

    expect(response.text).toContain(
      "The puzzle master is not expecting to hear from you at this time."
    );
  });

  it("clears only the sender's own entry's reply in a quest several play", async () => {
    await QuestService.createQuest({
      name: "race",
      entrants: [
        { kind: "team", name: "team-a" },
        { kind: "user", name: "player" },
      ],
      puzzles: [{ puzzleName: "colors" }],
    });
    await QuestService.startQuest("race");
    for (const index of [0, 1]) {
      await setChallenge(
        "race",
        await entryIdOf("race", index),
        "Onward",
        `Confirmed for entry ${index}`
      );
    }

    // From the team's member.
    const response = await text("+15551230002", "onward");

    expect(response.text).toContain("Confirmed for entry 0");
    const [team, player] = (await storedQuest("race")).entries;
    expect(team!.challenge?.answeredAt).toEqual(expect.any(Date));
    expect(player!.challenge?.answeredAt).toBeUndefined();
  });

  it("tells unknown numbers they are not registered", async () => {
    const response = await text("+15550000000", "hello");

    expect(response.text).toContain(
      "You are not a registered user of this service"
    );
  });

  it("says a challenge a teammate answered a moment before is already answered", async () => {
    await createQuest("team-quest", "team-a");
    await QuestService.startQuest("team-quest");
    await setChallenge(
      "team-quest",
      await entryIdOf("team-quest"),
      "Onward",
      "Well done"
    );
    // The teammate's answer lands between finding the challenge and recording
    // this one.
    const updateOne = QuestModel.updateOne.bind(QuestModel);
    vi.spyOn(QuestModel, "updateOne").mockImplementationOnce(((
      ...args: Parameters<typeof QuestModel.updateOne>
    ) =>
      QuestModel.collection
        .updateOne(
          { name: "team-quest" },
          { $set: { "entries.0.challenge.answeredAt": new Date() } }
        )
        .then(() => updateOne(...args))) as typeof QuestModel.updateOne);

    const response = await text("+15551230002", "onward");

    expect(response.text).toContain(
      "This challenge has already been answered."
    );
  });

  it("asks the sender to try again when the database fails, logging why", async () => {
    const logs = recordLogs();
    vi.spyOn(UserModel, "find").mockRejectedValueOnce(new Error("offline"));

    const response = await text("+15551230001", "ready");

    expect(response.status).toBe(200);
    expect(response.text).toContain(
      "The puzzle master couldn't check your answer just now."
    );
    expect(logs).toContainEqual(
      expect.objectContaining({ level: "error", event: "text-failed" })
    );
  });

  it("never answers for players without a phone number when the sender is missing", async () => {
    await UserModel.create(user("phoneless", ""));
    await createQuest("phoneless-quest", "phoneless");
    await QuestService.startQuest("phoneless-quest");
    await setChallenge(
      "phoneless-quest",
      await entryIdOf("phoneless-quest"),
      "Ready",
      "Confirmed"
    );

    const response = await text("", "ready");

    expect(response.text).toContain(
      "You are not a registered user of this service"
    );
    expect(
      (await storedQuest("phoneless-quest")).entries[0]!.challenge?.answeredAt
    ).toBeUndefined();
  });

  it("logs what became of an answer, but no sender's number", async () => {
    const logs = recordLogs();

    await text("+15551230001", "ready");

    expect(logs).toContainEqual(
      expect.objectContaining({ event: "text-answered", outcome: "right" })
    );
    expect(JSON.stringify(logs)).not.toContain("5551230001");
  });

  describe("about texting itself", () => {
    const EMPTY_REPLY = '<?xml version="1.0" encoding="UTF-8"?><Response/>';

    it.each(["STOP", " stop ", "Unsubscribe", "cancel", "END", "quit"])(
      "turns off texts for everyone with the number on %j, without answering or replying",
      async (body) => {
        await UserModel.create(
          user("same-phone", "+15551230001", { sms: true })
        );

        const response = await text("+15551230001", body);

        expect(response.text).toBe(EMPTY_REPLY);
        expect(await smsOf("player")).toBe(false);
        expect(await smsOf("same-phone")).toBe(false);
        expect(await smsOf("teammate")).toBe(true);
        expect(
          (await storedQuest("player-quest")).entries[0]!.challenge?.answeredAt
        ).toBeUndefined();
      }
    );

    it.each(["START", "unstop"])(
      "turns texts back on for the number on %j",
      async (body) => {
        await text("+15551230001", "STOP");

        const response = await text("+15551230001", body);

        expect(response.text).toBe(EMPTY_REPLY);
        expect(await smsOf("player")).toBe(true);
      }
    );

    it("follows what Twilio says a text asks, when it says", async () => {
      const response = await sendWebhook("/api/v1/webhooks/twilio/messages", {
        From: "+15551230001",
        Body: "please stop now",
        OptOutType: "STOP",
      });

      expect(response.text).toBe(EMPTY_REPLY);
      expect(await smsOf("player")).toBe(false);
    });

    it("leaves HELP to Twilio, changing nothing", async () => {
      const response = await text("+15551230001", "help");

      expect(response.text).toBe(EMPTY_REPLY);
      expect(await smsOf("player")).toBe(true);
      expect(
        (await storedQuest("player-quest")).entries[0]!.challenge?.answeredAt
      ).toBeUndefined();
    });

    it("takes YES as an answer, since a challenge may ask for one", async () => {
      await setChallenge(
        "player-quest",
        await entryIdOf("player-quest"),
        "Yes",
        "Agreed"
      );

      const response = await text("+15551230001", "YES");

      expect(response.text).toContain("Agreed");
      expect(await smsOf("player")).toBe(true);
    });

    it("leaves a phrase that only contains a keyword to the challenge", async () => {
      const response = await text("+15551230001", "stop ready");

      expect(response.text).toContain("Your next clue is under the mat.");
      expect(await smsOf("player")).toBe(true);
    });
  });
});

describe("POST /api/v1/quests/{questName}/{teams|players}/{entrant}/text-messages", () => {
  let twilioRequests: { data?: unknown }[];

  let adminToken = "";

  beforeEach(async () => {
    config.PQ_TWILIO_ACCOUNT_SID = ACCOUNT_SID;
    config.PQ_TWILIO_AUTH_TOKEN = AUTH_TOKEN;
    config.PQ_TWILIO_MESSAGING_SERVICE_ID = MESSAGING_SERVICE_SID;
    twilioRequests = [];
    vi.spyOn(Twilio.RequestClient.prototype, "request").mockImplementation(
      async (options) => {
        twilioRequests.push(options);
        return {
          statusCode: 201,
          body: JSON.stringify({
            sid: `SM${"2".repeat(32)}`,
            status: "queued",
          }),
          headers: {},
        };
      }
    );
    adminToken = (await startSessions("admin")).admin;
  });

  afterEach(() => {
    config.PQ_TWILIO_ACCOUNT_SID = undefined;
    config.PQ_TWILIO_AUTH_TOKEN = undefined;
    config.PQ_TWILIO_MESSAGING_SERVICE_ID = undefined;
  });

  /**
   * Texts an entrant's players.
   * @param fields the quest, the entrant's address, such as "teams/team-a",
   *  and the body
   * @returns the request
   */
  function send({
    questName,
    entrant,
    ...body
  }: { questName: string; entrant: string } & Record<
    string,
    string
  >): request.Test {
    return request(app)
      .post(`/api/v1/quests/${questName}/${entrant}/text-messages`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send(body);
  }

  /**
   * Makes the Twilio API refuse texts to one number, as it does, and accept
   * the rest.
   * @param to the number
   * @param code Twilio's error code
   */
  function twilioFails(to: string, code: number) {
    vi.mocked(Twilio.RequestClient.prototype.request).mockImplementation(
      async (options) => {
        twilioRequests.push(options);
        const refused = (options.data as { To: string }).To === to;
        return {
          statusCode: refused ? 400 : 201,
          body: JSON.stringify(
            refused
              ? { code, message: `Not sent to ${to}`, status: 400 }
              : { sid: `SM${"2".repeat(32)}`, status: "queued" }
          ),
          headers: {},
        };
      }
    );
  }

  it("texts each team member who accepts texts, through the Twilio API", async () => {
    await createQuest("team-quest", "team-a");
    await QuestService.startQuest("team-quest");

    const response = await send({
      questName: "team-quest",
      entrant: "teams/team-a",
      message: "Check the garden.",
      expectedResponse: "Found it",
      responseConfirmation: "Well done!",
    });

    expect(response.status).toBe(204);
    expect(twilioRequests).toHaveLength(1);
    expect(twilioRequests[0]).toMatchObject({
      method: "post",
      uri: `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json`,
      username: ACCOUNT_SID,
      password: "auth-token",
      data: {
        To: "+15551230002",
        MessagingServiceSid: MESSAGING_SERVICE_SID,
        Body: "From Quest Offscreen by The PuzzleQuest Game\n\nCheck the garden.\n\nReply 'STOP' to unsubscribe",
      },
    });
    const [entry] = (await storedQuest("team-quest")).entries;
    expect(entry!.challenge).toMatchObject({
      message: "Check the garden.",
      answer: "Found it",
      confirmation: "Well done!",
    });
    expect(entry!.messages).toEqual([
      {
        text: "Check the garden.",
        sentAt: expect.any(Date),
        challengeId: entry!.challenge!.challengeId,
      },
    ]);
  });

  it("texts every playing entry's players, setting each entry's reply", async () => {
    await QuestService.createQuest({
      name: "race",
      entrants: [
        { kind: "team", name: "team-a" },
        { kind: "user", name: "player" },
      ],
      puzzles: [{ puzzleName: "colors" }],
    });
    await QuestService.startQuest("race");

    const response = await request(app)
      .post("/api/v1/quests/race/text-messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        message: "Meet at the fountain.",
        expectedResponse: "Here",
        responseConfirmation: "See you there!",
      });

    expect(response.status).toBe(204);
    expect(
      twilioRequests.map((sent) => (sent.data as { To: string }).To).sort()
    ).toEqual(["+15551230001", "+15551230002"]);
    for (const entry of (await storedQuest("race")).entries) {
      expect(entry.challenge).toMatchObject({
        answer: "Here",
        confirmation: "See you there!",
      });
    }
  });

  it("refuses to text everyone before anyone is playing", async () => {
    await createQuest("team-quest", "team-a");

    const response = await request(app)
      .post("/api/v1/quests/team-quest/text-messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ message: "Too soon." });

    expect(response.status).toBe(409);
    expect(JSON.parse(response.text).type).toBe("/problems/wrong-state");
    expect(twilioRequests).toHaveLength(0);
  });

  it("texts the team's members, even when a user has the team's name", async () => {
    // Names alone couldn't tell these apart; the quest refers to the team.
    await UserModel.create(user("team-a", "+15551230009", { sms: true }));
    await createQuest("team-quest", "team-a", "team");
    await QuestService.startQuest("team-quest");

    const response = await send({
      questName: "team-quest",
      entrant: "teams/team-a",
      message: "Check the garden.",
      expectedResponse: "Found it",
      responseConfirmation: "Well done!",
    });

    expect(response.status).toBe(204);
    expect(
      twilioRequests.map((sent) => (sent.data as { To: string }).To)
    ).toEqual(["+15551230002"]);
  });

  it("reports that a deleted team isn't playing the quest", async () => {
    await createQuest("team-quest", "team-a");
    await QuestService.startQuest("team-quest");
    await TeamModel.deleteMany({});

    const response = await send({
      questName: "team-quest",
      entrant: "teams/team-a",
      message: "Check the garden.",
      expectedResponse: "Found it",
      responseConfirmation: "Well done!",
    });

    expect(response.status).toBe(404);
    expect(JSON.parse(response.text).detail).toBe(
      "team team-a isn't playing quest team-quest"
    );
    expect(twilioRequests).toHaveLength(0);
  });

  it("reports a Twilio API error without its details, logging its code but no number", async () => {
    const logs = recordLogs();
    await createQuest("player-quest", "player");
    await QuestService.startQuest("player-quest");
    vi.mocked(Twilio.RequestClient.prototype.request).mockResolvedValue({
      statusCode: 400,
      body: JSON.stringify({
        code: 21211,
        message: "The 'To' number is not a valid phone number.",
        status: 400,
      }),
      headers: {},
    });

    const response = await send({
      questName: "player-quest",
      entrant: "players/player",
      message: "Hi",
    });

    expect(response.status).toBe(502);
    expect(JSON.parse(response.text)).toMatchObject({
      type: "/problems/messaging-failed",
      detail:
        "1 of 1 text messages couldn't be sent; the message is shown in the app",
    });
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "text-not-sent",
        code: 21211,
        status: 400,
      })
    );
    expect(JSON.stringify(logs)).not.toContain("5551230001");
  });

  it("texts every number, even after one fails, and says how many failed", async () => {
    await QuestService.createQuest({
      name: "race",
      entrants: [
        { kind: "team", name: "team-a" },
        { kind: "user", name: "player" },
      ],
      puzzles: [{ puzzleName: "colors" }],
    });
    await QuestService.startQuest("race");
    twilioFails("+15551230001", 21211);

    const response = await request(app)
      .post("/api/v1/quests/race/text-messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ message: "Meet at the fountain." });

    expect(response.status).toBe(502);
    expect(JSON.parse(response.text).detail).toBe(
      "1 of 2 text messages couldn't be sent; the message is shown in the app"
    );
    expect(
      twilioRequests.map((sent) => (sent.data as { To: string }).To).sort()
    ).toEqual(["+15551230001", "+15551230002"]);
    // Kept for the app and the console all the same.
    for (const entry of (await storedQuest("race")).entries) {
      expect(entry.messages.map(({ text }) => text)).toEqual([
        "Meet at the fountain.",
      ]);
    }
  });

  it("stops texting a number that has opted out, and doesn't count it as failed", async () => {
    await QuestService.createQuest({
      name: "race",
      entrants: [
        { kind: "team", name: "team-a" },
        { kind: "user", name: "player" },
      ],
      puzzles: [{ puzzleName: "colors" }],
    });
    await QuestService.startQuest("race");
    twilioFails("+15551230001", 21610);
    const logs = recordLogs();

    const response = await request(app)
      .post("/api/v1/quests/race/text-messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ message: "Meet at the fountain." });

    expect(response.status).toBe(204);
    expect(
      twilioRequests.map((sent) => (sent.data as { To: string }).To).sort()
    ).toEqual(["+15551230001", "+15551230002"]);
    expect(await smsOf("player")).toBe(false);
    expect(await smsOf("teammate")).toBe(true);
    expect(logs).toContainEqual(
      expect.objectContaining({ event: "text-opted-out" })
    );
    expect(JSON.stringify(logs)).not.toContain("5551230001");
  });

  it("refuses when no one on the quest accepts texts", async () => {
    await createQuest("quiet-quest", "quiet");
    await QuestService.startQuest("quiet-quest");

    const response = await send({
      questName: "quiet-quest",
      entrant: "players/quiet",
      message: "Hi",
      expectedResponse: "Found it",
      responseConfirmation: "Well done!",
    });

    expect(response.status).toBe(409);
    expect(JSON.parse(response.text)).toMatchObject({
      type: "/problems/no-recipients",
      detail: "No players with the app or accepting text messages found",
    });
    expect(twilioRequests).toHaveLength(0);
    // Nothing was sent, so the quest isn't waiting for an answer, or keeping
    // the challenge.
    const quest = await storedQuest("quiet-quest");
    expect(quest.entries[0]!.challenge).toBeUndefined();
    expect(quest.challenges).toEqual([]);
  });

  it("waits for the reply from only the entrant texted", async () => {
    await QuestService.createQuest({
      name: "race",
      entrants: [
        { kind: "team", name: "team-a" },
        { kind: "user", name: "player" },
      ],
      puzzles: [{ puzzleName: "colors" }],
    });
    await QuestService.startQuest("race");

    const response = await send({
      questName: "race",
      entrant: "players/player",
      message: "Check the garden.",
      expectedResponse: "Found it",
      responseConfirmation: "Well done!",
    });

    expect(response.status).toBe(204);
    expect(
      twilioRequests.map((sent) => (sent.data as { To: string }).To)
    ).toEqual(["+15551230001"]);
    const [team, player] = (await storedQuest("race")).entries;
    expect(team!.challenge).toBeUndefined();
    expect(team!.messages).toEqual([]);
    expect(player!.challenge?.answer).toBe("Found it");
  });

  it("isn't found for a user or team not playing the quest", async () => {
    await createQuest("player-quest", "player");
    await QuestService.startQuest("player-quest");

    for (const entrant of ["teams/team-a", "players/teammate"]) {
      const response = await send({
        questName: "player-quest",
        entrant,
        message: "Hi",
      });

      expect(response.status).toBe(404);
      expect(JSON.parse(response.text).type).toBe("/problems/not-found");
    }
    expect(twilioRequests).toHaveLength(0);
  });

  it("refuses a quest that is not in progress", async () => {
    await createQuest("player-quest", "player");

    const response = await send({
      questName: "player-quest",
      entrant: "players/player",
      message: "Hi",
    });

    expect(response.status).toBe(409);
    expect(JSON.parse(response.text).type).toBe("/problems/wrong-state");
    expect(twilioRequests).toHaveLength(0);
  });

  it("refuses a reply to wait for without a confirmation to send back", async () => {
    await createQuest("player-quest", "player");
    await QuestService.startQuest("player-quest");

    const response = await send({
      questName: "player-quest",
      entrant: "players/player",
      message: "Hi",
      expectedResponse: "Found it",
    });

    expect(response.status).toBe(400);
    expect(JSON.parse(response.text).errors).toEqual([
      {
        path: "body.responseConfirmation",
        message: "A reply to wait for needs a confirmation to send back",
      },
    ]);
  });
});

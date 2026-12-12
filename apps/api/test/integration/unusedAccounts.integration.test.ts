// Removing unused accounts (src/services/unusedAccounts.service.ts), by the
// server once a day and by the remove-unused-accounts command.
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { startTestDatabase } from "../database.js";
import { recordLogs } from "../logs.js";

const { config } = await import("../../src/config.js");
const { run } = await import("../../src/admin/cli.js");
const { AuthorizationLevel, TeamModel, UserModel } =
  await import("../../src/models/user.model.js");
const { QuestModel } = await import("../../src/models/quest.model.js");
const { QuestEventModel } =
  await import("../../src/models/questEvent.model.js");
const UnusedAccounts =
  await import("../../src/services/unusedAccounts.service.js");

const ONE_DAY = 24 * 60 * 60 * 1000;
/** The time the tests count from, so nothing depends on the real clock. */
const NOW = new Date("2027-03-01T12:00:00Z");
const DAYS = 7;

let mongoServer: MongoMemoryServer;

beforeAll(async () => {
  mongoServer = await startTestDatabase();
  config.PQ_MONGODB_URI = mongoServer.getUri("puzzlequest");
  await mongoose.connect(config.PQ_MONGODB_URI);
}, 120000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await mongoose.connection.db!.dropDatabase();
});

/**
 * Makes an ID as if made some days before NOW: an ID starts with the time
 * it was made, in seconds.
 * @param daysAgo how many days before NOW
 * @returns the ID
 */
function madeDaysAgo(daysAgo: number): Types.ObjectId {
  const seconds = Math.floor((NOW.getTime() - daysAgo * ONE_DAY) / 1000);
  const rest = new Types.ObjectId().toHexString().slice(8);
  return new Types.ObjectId(seconds.toString(16).padStart(8, "0") + rest);
}

/**
 * Makes a user, by default a player who signed up 8 days before NOW and
 * hasn't verified their address.
 * @param userName the user's name
 * @param fields fields to set, such as how many days ago they signed up
 * @returns the user's ID
 */
async function makeUser(
  userName: string,
  {
    daysAgo = 8,
    ...fields
  }: { daysAgo?: number } & Record<string, unknown> = {}
): Promise<Types.ObjectId> {
  const _id = madeDaysAgo(daysAgo);
  await UserModel.create({
    _id,
    userName,
    displayName: userName,
    email: `${userName}@example.com`,
    password: "hashed",
    authorizationLevel: AuthorizationLevel.USER,
    ...fields,
  });
  return _id;
}

/**
 * Makes a quest with an entry for each user given.
 * @param name the quest's name
 * @param userIds the users playing it
 * @param fields fields to set, such as fromTemplate
 */
async function makeQuest(
  name: string,
  userIds: Types.ObjectId[],
  fields: Record<string, unknown> = {}
): Promise<void> {
  await QuestModel.create({
    name,
    displayName: name,
    entries: userIds.map((id) => ({
      assignee: { kind: "user", id },
      status: 0,
      puzzles: [],
    })),
    ...fields,
  });
}

/** The names of the users there are now, in order. */
async function userNames(): Promise<string[]> {
  return (await UserModel.find({}, { userName: 1 }).lean())
    .map(({ userName }) => userName)
    .sort();
}

describe("an unused account", () => {
  it("is a player's, unverified, made more than the days before, and not used", async () => {
    await makeUser("old", { daysAgo: DAYS + 1 });
    await makeUser("new", { daysAgo: DAYS - 1 });

    const unused = await UnusedAccounts.findUnusedAccounts(NOW, DAYS);

    expect(unused).toEqual([
      {
        userName: "old",
        madeAt: new Date(
          Math.floor((NOW.getTime() - (DAYS + 1) * ONE_DAY) / 1000) * 1000
        ),
        copies: [],
      },
    ]);
  });

  it("is never one that's verified, kept, staff's or an administrator's", async () => {
    await makeUser("verified", { emailVerifiedAt: new Date() });
    await makeUser("kept", { keep: true });
    await makeUser("staff", { authorizationLevel: AuthorizationLevel.STAFF });
    await makeUser("admin", { authorizationLevel: AuthorizationLevel.ADMIN });
    await makeUser("unused", { keep: false });

    const unused = await UnusedAccounts.findUnusedAccounts(NOW, DAYS);

    expect(unused.map(({ userName }) => userName)).toEqual(["unused"]);
  });

  it("is never one in a team, or in a quest that isn't its own copy of a template", async () => {
    const member = await makeUser("member");
    const booked = await makeUser("booked");
    const sharing = await makeUser("sharing");
    const other = await makeUser("other", { daysAgo: 1 });
    const copied = await makeUser("copied");
    await TeamModel.create({
      teamName: "team",
      displayName: "Team",
      joinCode: "code",
      memberIds: [member],
    });
    await makeQuest("booked-event", [booked]);
    // A copy with another entry isn't the player's own.
    await makeQuest("shared-copy", [sharing, other], { fromTemplate: "tour" });
    await makeQuest("tour-copied", [copied], { fromTemplate: "tour" });

    const unused = await UnusedAccounts.findUnusedAccounts(NOW, DAYS);

    expect(unused).toEqual([
      expect.objectContaining({ userName: "copied", copies: ["tour-copied"] }),
    ]);
  });

  it("is never one that has done something in a quest", async () => {
    await makeUser("solver");
    const answerer = await makeUser("answerer");
    await makeUser("idle");
    await QuestEventModel.create({
      questName: "tour-solver",
      type: "PuzzleSolved",
      at: NOW,
      actor: "solver",
    });
    // Events the system logged, such as a copy starting itself, name no one.
    await QuestEventModel.create({
      questName: "tour-idle",
      type: "QuestStarted",
      at: NOW,
    });
    await makeQuest("tour-answerer", [answerer], {
      fromTemplate: "tour",
      entries: [
        {
          assignee: { kind: "user", id: answerer },
          status: 1,
          puzzles: [],
          challenge: {
            challengeId: new Types.ObjectId(),
            message: "What's red?",
            answer: "apple",
            confirmation: "Yes",
            sentAt: NOW,
            answeredAt: NOW,
            answeredBy: answerer,
            answeredVia: "sms",
          },
        },
      ],
    });

    const unused = await UnusedAccounts.findUnusedAccounts(NOW, DAYS);

    expect(unused.map(({ userName }) => userName)).toEqual(["idle"]);
  });

  it("can be looked for by name", async () => {
    await makeUser("first");
    await makeUser("second");

    const unused = await UnusedAccounts.findUnusedAccounts(NOW, DAYS, [
      "second",
    ]);

    expect(unused.map(({ userName }) => userName)).toEqual(["second"]);
  });
});

describe("removing unused accounts", () => {
  it("removes them with their own copies of templates, and logs it", async () => {
    const logs = recordLogs();
    const unused = await makeUser("unused");
    const kept = await makeUser("kept", { keep: true });
    await makeQuest("tour-unused", [unused], { fromTemplate: "tour" });
    await makeQuest("walk-unused", [unused], { fromTemplate: "walk" });
    await makeQuest("tour-kept", [kept], { fromTemplate: "tour" });

    const removed = await UnusedAccounts.removeUnusedAccounts(NOW, DAYS);

    expect(removed.map(({ userName }) => userName)).toEqual(["unused"]);
    expect(await userNames()).toEqual(["kept"]);
    expect(
      (await QuestModel.find({}, { name: 1 }).lean()).map(({ name }) => name)
    ).toEqual(["tour-kept"]);
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "unused-account-removed",
        userName: "unused",
        copies: ["tour-unused", "walk-unused"],
      })
    );
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "unused-accounts-removed",
        accounts: 1,
        copies: 2,
      })
    );
  });

  it("logs, and removes nothing, when there are none", async () => {
    const logs = recordLogs();
    await makeUser("recent", { daysAgo: 1 });

    expect(await UnusedAccounts.removeUnusedAccounts(NOW, DAYS)).toEqual([]);

    expect(await userNames()).toEqual(["recent"]);
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "unused-accounts-removed",
        accounts: 0,
        copies: 0,
      })
    );
  });
});

describe("removing unused accounts each day", () => {
  it("removes them when PQ_REMOVE_UNUSED_ACCOUNTS is true", async () => {
    config.PQ_REMOVE_UNUSED_ACCOUNTS = true;
    onTestFinished(() => {
      config.PQ_REMOVE_UNUSED_ACCOUNTS = false;
    });
    // Made long enough ago to be unused by the real clock's time, which the
    // server counts from.
    await UserModel.create({
      _id: Types.ObjectId.createFromTime(
        Math.floor((Date.now() - 30 * ONE_DAY) / 1000)
      ),
      userName: "unused",
      displayName: "Unused",
      email: "unused@example.com",
      password: "hashed",
    });

    const stop = UnusedAccounts.scheduleUnusedAccountRemoval({
      firstAfter: 0,
      every: ONE_DAY,
    });
    onTestFinished(stop);

    await vi.waitFor(
      async () => expect(await UserModel.countDocuments()).toBe(0),
      { timeout: 30000, interval: 100 }
    );
  });

  it("logs a run that fails, and runs again the next day", async () => {
    config.PQ_REMOVE_UNUSED_ACCOUNTS = true;
    onTestFinished(() => {
      config.PQ_REMOVE_UNUSED_ACCOUNTS = false;
    });
    const logs = recordLogs();
    const find = vi.spyOn(UserModel, "find").mockImplementationOnce(() => {
      throw new Error("the database is away");
    });
    onTestFinished(() => find.mockRestore());

    const stop = UnusedAccounts.scheduleUnusedAccountRemoval({
      firstAfter: 0,
      every: 0,
    });
    onTestFinished(stop);

    await vi.waitFor(
      () => {
        expect(logs).toContainEqual(
          expect.objectContaining({ event: "unused-accounts-failed" })
        );
        expect(logs).toContainEqual(
          expect.objectContaining({ event: "unused-accounts-removed" })
        );
      },
      { timeout: 30000, interval: 100 }
    );
  });

  it("stops, even during a run", async () => {
    config.PQ_REMOVE_UNUSED_ACCOUNTS = true;
    onTestFinished(() => {
      config.PQ_REMOVE_UNUSED_ACCOUNTS = false;
    });
    const logs = recordLogs();
    const setTimeout = vi.spyOn(globalThis, "setTimeout");
    onTestFinished(() => setTimeout.mockRestore());
    let stop = () => {};
    // Stops while the first run is looking for accounts.
    const find = UserModel.find.bind(UserModel);
    const finding = vi.spyOn(UserModel, "find").mockImplementationOnce(((
      ...args: Parameters<typeof find>
    ) => {
      stop();
      return find(...args);
    }) as typeof find);
    onTestFinished(() => finding.mockRestore());

    stop = UnusedAccounts.scheduleUnusedAccountRemoval({
      firstAfter: 0,
      every: 0,
    });
    await vi.waitFor(
      () =>
        expect(logs).toContainEqual(
          expect.objectContaining({ event: "unused-accounts-removed" })
        ),
      { timeout: 30000, interval: 100 }
    );

    // Only the first run was scheduled (vi.waitFor's own waits aren't 0 ms).
    expect(setTimeout.mock.calls.filter(([, ms]) => ms === 0)).toHaveLength(1);
  });

  it("does nothing when PQ_REMOVE_UNUSED_ACCOUNTS isn't true", () => {
    const setTimeout = vi.spyOn(globalThis, "setTimeout");
    onTestFinished(() => setTimeout.mockRestore());

    const stop = UnusedAccounts.scheduleUnusedAccountRemoval({ firstAfter: 0 });
    stop();

    expect(setTimeout).not.toHaveBeenCalled();
  });
});

describe("the remove-unused-accounts command", () => {
  /**
   * Runs the command, which closes its connection, and connects again.
   * @param args the command line
   * @returns the exit code and what it wrote
   */
  async function command(...args: string[]) {
    const lines: string[] = [];
    const write = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((line) => {
        lines.push(String(line));
        return true;
      });
    try {
      return { code: await run(args), output: lines.join("") };
    } finally {
      write.mockRestore();
      await mongoose.connect(config.PQ_MONGODB_URI);
    }
  }

  beforeEach(async () => {
    // The command counts from now, by the real clock.
    await UserModel.create({
      _id: Types.ObjectId.createFromTime(
        Math.floor(new Date("2026-01-02T00:00:00Z").getTime() / 1000)
      ),
      userName: "unused",
      displayName: "Unused",
      email: "unused@example.com",
      password: "hashed",
    });
    await makeQuest("tour-unused", [(await UserModel.findOne().lean())!._id], {
      fromTemplate: "tour",
    });
  });

  it("lists them, removing nothing, with --preview", async () => {
    const { code, output } = await command(
      "remove-unused-accounts",
      "--preview"
    );

    expect(code).toBe(0);
    expect(output).toContain("1 unused account would be removed:");
    expect(output).toContain(
      "  unused, made 2026-01-02, with its unplayed copy tour-unused"
    );
    expect(output).toContain("Nothing was removed.");
    expect(await userNames()).toEqual(["unused"]);
  });

  it("removes them", async () => {
    const { code, output } = await command("remove-unused-accounts");

    expect(code).toBe(0);
    expect(output).toContain("Removed 1 unused account:");
    expect(await userNames()).toEqual([]);
    expect(await QuestModel.countDocuments()).toBe(0);
  });

  it("says when there are none", async () => {
    await UserModel.updateMany({}, { $set: { keep: true } });

    const { code, output } = await command(
      "remove-unused-accounts",
      "--preview"
    );

    expect(code).toBe(0);
    expect(output).toContain("There are no unused accounts.");
  });

  it("explains itself when used wrongly", async () => {
    const error = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    onTestFinished(() => error.mockRestore());

    expect(await run(["remove-unused-accounts", "--now"])).toBe(2);
    expect(await run(["remove-unused-accounts", "--preview", "x"])).toBe(2);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("Usage:"));
  });
});

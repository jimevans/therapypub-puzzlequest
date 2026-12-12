// What keeps accounts from being removed as unused (the user's keep), and
// the limits on sign-ups from every address together and on verification
// emails each day.
import type { Express } from "express";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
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
import { startSessions } from "../sessions.js";

vi.mock("../../src/services/email.service.js", () => ({
  sendEmail: vi.fn(async () => ({ status: "success", statusCode: 200 })),
}));

const { config } = await import("../../src/config.js");
const { createApp } = await import("../../src/createApp.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");
const EmailService = await import("../../src/services/email.service.js");
const EmailVerificationService =
  await import("../../src/services/emailVerification.service.js");
const { signUpRateLimiter, signUpTotalRateLimiter } =
  await import("../../src/middleware/rateLimiter.js");

let mongoServer: MongoMemoryServer | undefined;
let app: Express;
let sessions: Record<string, string>;

beforeAll(async () => {
  mongoServer = await startTestDatabase();
  await mongoose.connect(mongoServer.getUri());
  await UserModel.init();
  // Verification links need the site's address.
  config.PQ_BASE_URL = "https://quest.example.com";
  app = createApp();
}, 120000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

beforeEach(async () => {
  await UserModel.deleteMany({});
  // Each test starts with every limit unused.
  await signUpRateLimiter.resetKey("::ffff:127.0.0.1");
  await signUpTotalRateLimiter.resetKey("everyone");
  EmailVerificationService.resetDailyEmails();
  vi.mocked(EmailService.sendEmail).mockClear();
  await UserModel.create(
    ["admin", "player"].map((userName) => ({
      userName,
      displayName: userName,
      email: `${userName}@example.com`,
      password: "hashed",
      authorizationLevel:
        userName === "admin"
          ? AuthorizationLevel.ADMIN
          : AuthorizationLevel.USER,
    }))
  );
  sessions = await startSessions("admin", "player");
});

/**
 * Signs up a new player, or creates one as the administrator.
 * @param userName the new user's name
 * @param asAdmin true to create it as the administrator
 * @returns the response
 */
function signUp(userName: string, asAdmin = false) {
  const sent = request(app)
    .post("/api/v1/users")
    .send({
      userName,
      email: `${userName}@example.com`,
      password: "a long enough password",
    });
  return asAdmin ? sent.set("Authorization", `Bearer ${sessions.admin}`) : sent;
}

/**
 * Gets a user as someone signed in.
 * @param userName the user
 * @param as who asks
 * @returns the user's resource
 */
async function getUser(userName: string, as: string) {
  const response = await request(app)
    .get(`/api/v1/users/${userName}`)
    .set("Authorization", `Bearer ${sessions[as]}`);
  expect(response.status).toBe(200);
  return response.body as Record<string, unknown>;
}

/**
 * Sets the time Date.now() gives until the end of the test.
 * @param at the time
 */
function setClock(at: Date): void {
  vi.useFakeTimers({ toFake: ["Date"], now: at });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

describe("keeping an account", () => {
  it("is shown only to administrators", async () => {
    expect(await getUser("player", "admin")).toMatchObject({ keep: false });
    expect(await getUser("player", "player")).not.toHaveProperty("keep");
    const list = await request(app)
      .get("/api/v1/users")
      .set("Authorization", `Bearer ${sessions.admin}`);
    expect(list.body.items).toContainEqual(
      expect.objectContaining({ userName: "player", keep: false })
    );
  });

  it("is set for an account an administrator makes, but not one signed up", async () => {
    const made = await signUp("made", true);
    expect(made.status).toBe(201);
    expect(made.body.keep).toBe(true);

    const signedUp = await signUp("signedup");
    expect(signedUp.status).toBe(201);
    expect(signedUp.body).not.toHaveProperty("keep");
    expect(await getUser("signedup", "admin")).toMatchObject({ keep: false });
  });

  it("is set by verifying the email address, and stays when the address changes", async () => {
    await EmailVerificationService.sendVerificationEmail("player");
    const { text } = vi.mocked(EmailService.sendEmail).mock.lastCall![0];
    const token = /token=([\w-]+)/.exec(text)![1];

    expect(
      (await request(app).post("/api/v1/email-verifications").send({ token }))
        .status
    ).toBe(204);
    expect(await getUser("player", "admin")).toMatchObject({
      emailVerified: true,
      keep: true,
    });

    await request(app)
      .patch("/api/v1/users/player")
      .set("Authorization", `Bearer ${sessions.admin}`)
      .send({ email: "player-new@example.com" });
    expect(await getUser("player", "admin")).toMatchObject({
      emailVerified: false,
      keep: true,
    });
  });

  it("can be changed by an administrator", async () => {
    const patch = (keep: boolean) =>
      request(app)
        .patch("/api/v1/users/player")
        .set("Authorization", `Bearer ${sessions.admin}`)
        .send({ keep });

    expect((await patch(true)).body.keep).toBe(true);
    expect((await patch(false)).body.keep).toBe(false);
  });

  it("can't be changed by anyone else", async () => {
    const response = await request(app)
      .patch("/api/v1/users/player")
      .set("Authorization", `Bearer ${sessions.player}`)
      .send({ keep: true });

    expect(response.status).toBe(403);
    expect(response.body.type).toBe("/problems/forbidden");
    expect(
      (await UserModel.findOne({ userName: "player" }).lean())!.keep
    ).not.toBe(true);
  });
});

describe("sign-ups from every address together", () => {
  it(`are limited to PQ_SIGN_UPS_PER_HOUR, which is logged`, async () => {
    const logs = recordLogs();
    const limit = config.PQ_SIGN_UPS_PER_HOUR;
    config.PQ_SIGN_UPS_PER_HOUR = 2;
    onTestFinished(() => {
      config.PQ_SIGN_UPS_PER_HOUR = limit;
    });
    expect((await signUp("first")).status).toBe(201);
    expect((await signUp("second")).status).toBe(201);

    const stopped = await signUp("third");

    expect(stopped.status).toBe(429);
    expect(stopped.body.type).toBe("/problems/too-many-requests");
    expect(stopped.body.detail).toBe(
      "Too many people are signing up right now; please try again later"
    );
    expect(await UserModel.exists({ userName: "third" })).toBeNull();
    expect(logs).toContainEqual(
      expect.objectContaining({ event: "sign-ups-limited", limit: 2 })
    );
    // An administrator isn't limited.
    expect((await signUp("fourth", true)).status).toBe(201);
  });
});

describe("verification emails", () => {
  it("are limited each day to PQ_VERIFICATION_EMAILS_PER_DAY, which is logged once", async () => {
    const logs = recordLogs();
    const limit = config.PQ_VERIFICATION_EMAILS_PER_DAY;
    config.PQ_VERIFICATION_EMAILS_PER_DAY = 2;
    onTestFinished(() => {
      config.PQ_VERIFICATION_EMAILS_PER_DAY = limit;
    });
    // From the sessions' time, so they haven't expired.
    const start = Date.now();
    setClock(new Date(start));
    expect((await signUp("first")).status).toBe(201);
    expect((await signUp("second")).status).toBe(201);

    // Signing up still works, without the email.
    expect((await signUp("third")).status).toBe(201);
    expect(EmailService.sendEmail).toHaveBeenCalledTimes(2);
    const resend = () =>
      request(app)
        .post("/api/v1/users/player/email-verification-requests")
        .set("Authorization", `Bearer ${sessions.player}`);
    const refused = await resend();
    expect(refused.status).toBe(429);
    expect(refused.body.type).toBe("/problems/too-many-requests");
    expect(
      logs.filter(({ event }) => event === "verification-emails-limited")
    ).toEqual([expect.objectContaining({ level: "warn", limit: 2 })]);

    // A day after the day's first, there are more.
    setClock(new Date(start + 24 * 60 * 60 * 1000));
    expect((await resend()).status).toBe(204);
    expect(EmailService.sendEmail).toHaveBeenCalledTimes(3);
  });
});

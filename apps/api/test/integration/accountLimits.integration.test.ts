// Limits on changing an email address with wrong passwords, which go by user,
// and on signing up, which go by network address.
import bcrypt from "bcrypt";
import type { Express } from "express";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startSessions } from "../sessions.js";

vi.mock("../../src/services/email.service.js", () => ({
  sendEmail: vi.fn(async () => ({ status: "success", statusCode: 200 })),
}));

const { createApp } = await import("../../src/createApp.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");
const CURRENT = "the current password";
const WRONG = "a wrong guess";
const EMAIL_CHANGE_LIMIT = 5;
const SIGN_UP_LIMIT = 20;

let mongoServer: MongoMemoryServer | undefined;
let app: Express;

beforeAll(async () => {
  // The tests' stand-in for bcrypt (see setup.ts) refuses every password.
  vi.mocked(bcrypt.compare).mockImplementation(
    (async (guess: string) => guess !== WRONG) as never
  );
  mongoServer = await startTestDatabase();
  await mongoose.connect(mongoServer.getUri());
}, 120000);

beforeEach(async () => {
  // A new app for each test, so each starts with its own limits.
  app = createApp();
  await UserModel.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

/**
 * Makes users directly, so making them doesn't count as signing up.
 * @param userNames their names
 * @returns their sessions
 */
async function makeUsers(...userNames: string[]) {
  await UserModel.create(
    userNames.map((userName) => ({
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
  return await startSessions(...userNames);
}

function signUp(number: number, token?: string) {
  const sent = request(app)
    .post("/api/v1/users")
    .send({
      userName: `newcomer-${number}`,
      email: `newcomer-${number}@example.com`,
      password: CURRENT,
    });
  return token ? sent.set("Authorization", `Bearer ${token}`) : sent;
}

describe("changing an email address", () => {
  it("stops a user who keeps giving wrong passwords, but nobody else", async () => {
    const sessions = await makeUsers("careless", "careful");
    const change = (userName: string, currentPassword: string) =>
      request(app)
        .patch(`/api/v1/users/${userName}`)
        .set("Authorization", `Bearer ${sessions[userName]}`)
        .send({ email: `${userName}-new@example.com`, currentPassword });
    for (let attempt = 0; attempt < EMAIL_CHANGE_LIMIT; attempt++) {
      expect((await change("careless", WRONG)).status).toBe(422);
    }

    expect((await change("careless", CURRENT)).status).toBe(429);
    expect((await change("careful", CURRENT)).status).toBe(200);
  });

  it("doesn't count other mistakes, or changes that work", async () => {
    const { changer } = await makeUsers("changer");
    const patch = (body: object) =>
      request(app)
        .patch("/api/v1/users/changer")
        .set("Authorization", `Bearer ${changer}`)
        .send(body);
    for (let attempt = 0; attempt <= EMAIL_CHANGE_LIMIT; attempt++) {
      expect((await patch({ phone: "not a number" })).status).toBe(400);
      expect(
        (
          await patch({
            email: `changer-${attempt}@example.com`,
            currentPassword: CURRENT,
          })
        ).status
      ).toBe(200);
    }
  });
});

describe("signing up", () => {
  it(`allows ${SIGN_UP_LIMIT} sign-ups from one network address an hour`, async () => {
    for (let number = 0; number < SIGN_UP_LIMIT; number++) {
      expect((await signUp(number)).status).toBe(201);
    }

    const stopped = await signUp(SIGN_UP_LIMIT);

    expect(stopped.status).toBe(429);
    expect(JSON.parse(stopped.text).type).toBe("/problems/too-many-requests");
    expect(
      await UserModel.exists({ userName: `newcomer-${SIGN_UP_LIMIT}` })
    ).toBeNull();
  });

  it("doesn't limit an administrator creating users", async () => {
    const { admin } = await makeUsers("admin");

    for (let number = 0; number <= SIGN_UP_LIMIT; number++) {
      expect((await signUp(number, admin)).status).toBe(201);
    }
  });
});

// Tests that user names and email addresses don't depend on case: they're
// kept in lower case however they're written, and found in any case.
import type { Express } from "express";
import {
  afterAll,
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

const bcrypt = (await import("bcrypt")).default;
const { createApp } = await import("../../src/createApp.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");

let mongoServer: MongoMemoryServer | undefined;
let app: Express;

const PASSWORD = "a long enough password";

beforeAll(async () => {
  mongoServer = await startTestDatabase();
  await mongoose.connect(mongoServer.getUri());
  await UserModel.init();
  app = createApp();
}, 120000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

beforeEach(async () => {
  // The tests' stand-in for bcrypt (test/setup.ts) matches no password
  // unless told which.
  vi.mocked(bcrypt.compare).mockImplementation(
    async (password) => password === PASSWORD
  );
  await UserModel.deleteMany({});
});

function signUp(userName: string, email: string) {
  return request(app).post("/api/v1/users").send({
    userName,
    displayName: "Newcomer",
    email,
    password: PASSWORD,
  });
}

async function stored(userName: string) {
  return await UserModel.collection.findOne(
    { userName },
    { projection: { userName: 1, email: 1 } }
  );
}

describe("user names and email addresses", () => {
  it("are kept in lower case however they're signed up with", async () => {
    const response = await signUp("NewComer", "NewComer@Example.COM");

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      userName: "newcomer",
      email: "newcomer@example.com",
    });
    expect(await stored("newcomer")).toMatchObject({
      userName: "newcomer",
      email: "newcomer@example.com",
    });
  });

  it("are kept in lower case when saved some other way", async () => {
    await UserModel.create({
      userName: "ByHand",
      displayName: "By Hand",
      email: "ByHand@Example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.USER,
    });

    expect(await stored("byhand")).toMatchObject({
      userName: "byhand",
      email: "byhand@example.com",
    });
    expect(await UserModel.findOne({ userName: "BYHAND" })).not.toBeNull();
    expect(
      await UserModel.findOne({ email: "BYHAND@EXAMPLE.COM" })
    ).not.toBeNull();
  });

  it("can't be taken again in another case", async () => {
    await signUp("newcomer", "newcomer@example.com").expect(201);

    expect((await signUp("NEWCOMER", "other@example.com")).status).toBe(409);
    expect((await signUp("other", "NewComer@Example.com")).status).toBe(409);
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it("sign in in any case", async () => {
    await signUp("newcomer", "newcomer@example.com").expect(201);

    for (const userName of ["NewComer", "NEWCOMER@example.COM"]) {
      const response = await request(app)
        .post("/api/v1/sessions")
        .send({ userName, password: PASSWORD, client: "native" });
      expect(response.status).toBe(201);
    }
  });

  it("let a player reach their own account in any case", async () => {
    await signUp("newcomer", "newcomer@example.com").expect(201);
    const { newcomer } = await startSessions("newcomer");

    const response = await request(app)
      .get("/api/v1/users/NewComer")
      .set("Authorization", `Bearer ${newcomer}`);

    expect(response.status).toBe(200);
    expect(response.body.userName).toBe("newcomer");
  });

  it("keep a changed email address in lower case", async () => {
    await signUp("newcomer", "newcomer@example.com").expect(201);
    const { newcomer } = await startSessions("newcomer");

    await request(app)
      .patch("/api/v1/users/newcomer")
      .set("Authorization", `Bearer ${newcomer}`)
      .send({ email: "Changed@Example.com", currentPassword: PASSWORD })
      .expect(200);

    expect((await stored("newcomer"))?.email).toBe("changed@example.com");
  });
});

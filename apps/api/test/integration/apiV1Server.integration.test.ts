// Tests of GET /api/v1/server: which release of the server is running, for
// administrators' screens, and for no one else.
import type { Express } from "express";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { startTestDatabase } from "../database.js";
import mongoose from "mongoose";
import request from "supertest";
import { startSessions } from "../sessions.js";

const { createApp } = await import("../../src/createApp.js");
const { API_VERSION } = await import("../../src/api/v1/openapi.js");
const { serverInfoSchema } = await import("../../src/api/v1/server.js");
const { runningCommit } = await import("../../src/version.js");
const { AuthorizationLevel, UserModel } =
  await import("../../src/models/user.model.js");
const { SessionModel } = await import("../../src/models/session.model.js");

const PACKAGE_VERSION = (
  JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8")
  ) as { version: string }
).version;

let mongoServer: MongoMemoryServer | undefined;
let app: Express;
let sessions: Record<string, string> = {};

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
  await Promise.all([UserModel.deleteMany({}), SessionModel.deleteMany({})]);
  await UserModel.create([
    {
      userName: "player",
      displayName: "Player",
      email: "player@example.com",
      password: "hash",
    },
    {
      userName: "helper",
      displayName: "Helper",
      email: "helper@example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.STAFF,
    },
    {
      userName: "boss",
      displayName: "Boss",
      email: "boss@example.com",
      password: "hash",
      authorizationLevel: AuthorizationLevel.ADMIN,
    },
  ]);
  sessions = await startSessions("player", "helper", "boss");
});

it("tells an administrator the server's release, commit and API version", async () => {
  const response = await request(app)
    .get("/api/v1/server")
    .set("Authorization", `Bearer ${sessions.boss}`);

  expect(response.status).toBe(200);
  // A checkout isn't a release: no build wrote that it is.
  expect(response.body).toEqual({
    version: PACKAGE_VERSION,
    release: false,
    commit: runningCommit(),
    apiVersion: API_VERSION,
  });
  expect(serverInfoSchema.safeParse(response.body).success).toBe(true);
});

it.each(["player", "helper"])(
  "is only for administrators, not %s",
  async (who) => {
    const response = await request(app)
      .get("/api/v1/server")
      .set("Authorization", `Bearer ${sessions[who]}`);

    expect(response.status).toBe(403);
    expect(response.body).not.toHaveProperty("version");
  }
);

it("is only for those signed in", async () => {
  const response = await request(app).get("/api/v1/server");

  expect(response.status).toBe(401);
});

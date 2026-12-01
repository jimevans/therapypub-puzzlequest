// Tests of how the server serves the React app's built files. They use a small
// stand-in for the build, so they don't depend on the web app having been built.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";

const paths = vi.hoisted(() => ({ webDirectory: "" }));

vi.mock("../../src/paths.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/paths.js")>();
  return {
    ...actual,
    get webDirectory() {
      return paths.webDirectory;
    },
  };
});

const PAGE =
  '<!doctype html><script type="module" src="/assets/a.js"></script>';
const LARGE_SCRIPT = `export const text = "${"puzzle ".repeat(1000)}";`;

const temporaryDirectory = mkdtempSync(path.join(tmpdir(), "pq-web-"));
paths.webDirectory = path.join(temporaryDirectory, "built");
mkdirSync(path.join(paths.webDirectory, "assets"), { recursive: true });
writeFileSync(path.join(paths.webDirectory, "index.html"), PAGE);
writeFileSync(path.join(paths.webDirectory, "assets", "a.js"), LARGE_SCRIPT);
const WORKER = "const QUEST_OFFSCREEN_BUILD = {};";
writeFileSync(path.join(paths.webDirectory, "sw.js"), WORKER);

const { createApp } = await import("../../src/createApp.js");
const app = createApp();

describe("the web app", () => {
  afterAll(() => {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  it("serves its page, which browsers must check for changes", async () => {
    const response = await request(app).get("/login");

    expect(response.status).toBe(200);
    expect(response.type).toBe("text/html");
    expect(response.text).toBe(PAGE);
    expect(response.headers["cache-control"]).toBe("no-cache");
  });

  it("serves its page under the site's Content Security Policy", async () => {
    const response = await request(app).get("/login");

    const policy = response.headers["content-security-policy"];
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("style-src 'self'");
    expect(policy).not.toContain("unsafe");
  });

  it("lets browsers keep built files, whose names change with them", async () => {
    const response = await request(app).get("/assets/a.js");

    expect(response.status).toBe(200);
    expect(response.type).toBe("text/javascript");
    expect(response.headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable"
    );
  });

  it("compresses what it sends", async () => {
    const response = await request(app)
      .get("/assets/a.js")
      .set("Accept-Encoding", "gzip");

    expect(response.headers["content-encoding"]).toBe("gzip");
    expect(response.text).toBe(LARGE_SCRIPT);
  });

  it("answers 404, not the page, for a built file that doesn't exist", async () => {
    const response = await request(app).get("/assets/gone.js");

    expect(response.status).toBe(404);
    expect(response.text).not.toContain("<script");
  });

  it("serves the page with a 404 at an address it has no page for", async () => {
    const response = await request(app).get("/not-a-page");

    expect(response.status).toBe(404);
    expect(response.text).toBe(PAGE);
  });

  it("doesn't serve the page for a file that isn't there", async () => {
    const response = await request(app).get("/not-a-file.png");

    expect(response.status).toBe(404);
    expect(response.text).not.toBe(PAGE);
  });

  it("serves its service worker, which browsers must check for changes", async () => {
    const response = await request(app).get("/sw.js");

    expect(response.status).toBe(200);
    expect(response.type).toBe("text/javascript");
    expect(response.headers["cache-control"]).toBe("no-cache");
    expect(response.text).toBe(WORKER);
  });

  describe("before it has been built", () => {
    const built = paths.webDirectory;

    beforeAll(() => {
      paths.webDirectory = path.join(temporaryDirectory, "missing");
    });

    afterAll(() => {
      paths.webDirectory = built;
    });

    it("says so", async () => {
      const response = await request(createApp()).get("/login");

      expect(response.status).toBe(503);
      expect(response.text).toBe("The web app hasn't been built.");
    });

    it("has no service worker", async () => {
      const response = await request(createApp()).get("/sw.js");

      expect(response.status).toBe(404);
    });
  });
});

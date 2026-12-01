// Tests that pages opened on the infrastructure address (PQ_INFRASTRUCTURE_URL)
// go to the website (PQ_BASE_URL), and that nothing else on it does.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "../src/config.js";
import { createApp } from "../src/createApp.js";

const SITE = "https://questoffscreen.example";
const INFRASTRUCTURE = "https://infrastructure.example";

beforeEach(() => {
  config.PQ_BASE_URL = SITE;
  config.PQ_INFRASTRUCTURE_URL = INFRASTRUCTURE;
});

afterEach(() => {
  config.PQ_BASE_URL = undefined;
  config.PQ_INFRASTRUCTURE_URL = undefined;
});

/**
 * Opens a page as a browser does.
 * @param path the page's path
 * @param host the address's host
 * @returns the request
 */
function visit(path: string, host = "infrastructure.example") {
  return request(createApp())
    .get(path)
    .set({ Host: host, "Sec-Fetch-Mode": "navigate", Accept: "text/html" });
}

describe("a page opened on the infrastructure address", () => {
  it("goes to the same page on the website", async () => {
    const response = await visit("/quest/a-quest?view=board");

    expect(response.status).toBe(301);
    expect(response.headers.location).toBe(`${SITE}/quest/a-quest?view=board`);
  });

  it("goes to the website's legal pages, as the apps link them", async () => {
    const response = await visit("/policies/privacy.html");

    expect(response.headers.location).toBe(`${SITE}/policies/privacy.html`);
  });

  it("goes there from a browser that doesn't say it's navigating", async () => {
    const response = await request(createApp())
      .get("/")
      .set({ Host: "infrastructure.example", Accept: "text/html" });

    expect(response.headers.location).toBe(`${SITE}/`);
  });

  it("stays on the website when its path looks like another site", async () => {
    const response = await visit("//evil.example/");

    expect(response.headers.location).toBe(`${SITE}//evil.example/`);
  });
});

describe("the infrastructure address", () => {
  it("answers the apps' API calls itself", async () => {
    const response = await request(createApp())
      .get("/api/v1/users")
      .set({ Host: "infrastructure.example", Accept: "application/json" });

    expect(response.status).toBe(401);
  });

  it("answers fetches that aren't page visits itself", async () => {
    const response = await request(createApp())
      .get("/style/error.css")
      .set({ Host: "infrastructure.example", "Sec-Fetch-Mode": "no-cors" });

    expect(response.status).toBe(200);
  });

  it("answers a browser's API call itself, even asking for HTML", async () => {
    const response = await visit("/api/v1/users");

    expect(response.status).toBe(401);
  });
});

describe("pages that stay where they are", () => {
  it("answers pages on the website", async () => {
    const response = await visit("/style/error.css", "questoffscreen.example");

    expect(response.status).toBe(200);
  });

  it("answers pages everywhere when no infrastructure address is set", async () => {
    config.PQ_INFRASTRUCTURE_URL = undefined;

    const response = await visit("/style/error.css");

    expect(response.status).toBe(200);
  });

  it("answers pages when the two addresses are the same", async () => {
    config.PQ_INFRASTRUCTURE_URL = SITE;

    const response = await visit("/style/error.css", "questoffscreen.example");

    expect(response.status).toBe(200);
  });
});

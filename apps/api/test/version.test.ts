// Whether the server is a release: what its build wrote beside the commit.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readRelease } from "../src/version.js";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "pq-release-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/**
 * Writes a release file, as the Dockerfile does.
 * @param text what the build wrote
 * @returns the file's path
 */
function releaseFile(text: string): string {
  const file = path.join(folder, "DEPLOYED_RELEASE");
  writeFileSync(file, text);
  return file;
}

it("is a release when the build said so", () => {
  expect(readRelease(releaseFile("true\n"))).toBe(true);
});

it("isn't when the build said it isn't, as from main", () => {
  expect(readRelease(releaseFile("false\n"))).toBe(false);
});

it("isn't when the build wrote anything else", () => {
  expect(readRelease(releaseFile("yes\n"))).toBe(false);
});

it("isn't without the file, as in development", () => {
  expect(readRelease(path.join(folder, "missing"))).toBe(false);
});

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { deployedCommitFile, serverPackageFile } from "./paths.js";

let commit: string | undefined;
let version: string | undefined;

/**
 * Gets the release of the server running, such as 1.6.0: its package's
 * version, which every release sets.
 * @returns the version, or "unknown"
 */
export function serverVersion(): string {
  version ??= readVersion();
  return version;
}

/**
 * Reads the version from the server's package.json.
 * @returns the version, or "unknown"
 */
function readVersion(): string {
  try {
    const { version: found } = JSON.parse(
      readFileSync(serverPackageFile, "utf8")
    ) as { version?: unknown };
    return typeof found === "string" ? found : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Gets the Git commit the app is running: the one deployed, or in
 * development, the checked-out one.
 * @returns the commit's full hash, or "unknown"
 */
export function runningCommit(): string {
  commit ??= readCommit();
  return commit;
}

/**
 * Reads the commit.
 * @returns the commit's hash, or "unknown"
 */
function readCommit(): string {
  try {
    return readFileSync(deployedCommitFile, "utf8").trim();
  } catch {
    // Not deployed: ask Git.
  }
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: import.meta.dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

// Fetches the MongoDB that test files start (see test/database.ts) once,
// before any of them runs. Otherwise, on a machine without it, as CI always
// is, every test file downloads it at the same moment, and
// mongodb-memory-server's lock on the download fails some of them ("Cannot
// unlock file ... because it is not locked by this process"). Its version is
// set in the root package.json, to match production's MongoDB as closely as
// a public release allows.
import { MongoBinary } from "mongodb-memory-server";

export async function setup(): Promise<void> {
  await MongoBinary.getPath();
}

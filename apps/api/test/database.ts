// The database each test file starts for itself: a MongoDB of its own, in
// memory. Many test files start one at once, so on a busy machine (as CI's
// often is) one can take well over mongodb-memory-server's default of 10
// seconds to start; it's given a minute.
import { MongoMemoryServer } from "mongodb-memory-server";

/**
 * Starts a MongoDB for a test file.
 * @returns the server, to connect to with getUri() and stop when done
 */
export async function startTestDatabase(): Promise<MongoMemoryServer> {
  return await MongoMemoryServer.create({
    instance: { launchTimeout: 60_000 },
  });
}

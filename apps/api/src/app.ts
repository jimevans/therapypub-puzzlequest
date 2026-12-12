// Application startup: connects to MongoDB, then serves HTTP and websocket
// traffic, until the host asks it to stop. In production, the container runs
// the compiled dist/app.js (see the Dockerfile); during development,
// `npm run dev` runs this file directly. The application itself is defined in
// createApp.ts.
import * as http from "http";
import mongoose from "mongoose";
import { config, configSource } from "./config.js";
import { createApp } from "./createApp.js";
import { subscribeQuestEventHandlers } from "./events/subscribers.js";
import { logger } from "./logger.js";
import { mediaStore } from "./media/index.js";
import { ensureDefaultOrganization } from "./models/organization.model.js";
import { pushPlatforms } from "./services/push.service.js";
import { scheduleUnusedAccountRemoval } from "./services/unusedAccounts.service.js";
import * as WebSocketService from "./services/websocket.service.js";
import { createShutdown } from "./shutdown.js";
import { isRelease, runningCommit, serverVersion } from "./version.js";

// An error nothing caught leaves the server in a state no one planned for,
// so it's logged and the process ends; the host starts a fresh one.
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "uncaught exception");
  process.exit(1);
});
process.on("unhandledRejection", (err) => {
  logger.fatal({ err }, "unhandled promise rejection");
  process.exit(1);
});

logger.info(
  {
    configSource,
    version: serverVersion(),
    release: isRelease(),
    commit: runningCommit(),
    pushNotifications: pushPlatforms(),
    media: mediaStore.location,
    removeUnusedAccounts: config.PQ_REMOVE_UNUSED_ACCOUNTS
      ? `after ${config.PQ_UNUSED_ACCOUNT_DAYS} days`
      : false,
  },
  "starting"
);

mongoose.set("strictQuery", false);
mongoose.connection.on("error", (err) => {
  logger.error({ err }, "database connection error");
});

try {
  await mongoose.connect(config.PQ_MONGODB_URI);
} catch (err) {
  logger.fatal({ err }, "unable to connect to the database");
  process.exit(1);
}

// Every record belongs to an organization, so the default one must exist.
await ensureDefaultOrganization();
subscribeQuestEventHandlers();

const app = createApp();
const server = http.createServer(app);

const socketServer = WebSocketService.initialize();
WebSocketService.attachToServer(
  server,
  socketServer,
  app.get("trust proxy fn")
);

const shutdown = createShutdown({
  server,
  socketServer,
  disconnect: () => mongoose.disconnect(),
  log: logger,
  exit: (code) => process.exit(code),
});
const stopRemovingUnusedAccounts = scheduleUnusedAccountRemoval();
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    stopRemovingUnusedAccounts();
    void shutdown(signal);
  });
}

server.listen(config.PQ_PORT, () => {
  logger.info({ port: config.PQ_PORT }, "listening");
});

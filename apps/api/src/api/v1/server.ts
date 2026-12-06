// The server itself: which release is running, for administrators' screens.
import { z } from "zod";
import { runningCommit, serverVersion } from "../../version.js";
import { API_VERSION } from "./openapi.js";
import { defineRoute } from "./route.js";

/** Which release of the server is running. */
export const serverInfoSchema = z
  .object({
    version: z.string().meta({
      description: 'The server\'s release, such as "1.6.0", or "unknown".',
    }),
    commit: z.string().meta({
      description: 'The Git commit it was built from, in full, or "unknown".',
    }),
    apiVersion: z.string().meta({
      description:
        "The version of this API's description, as in /openapi.json.",
    }),
  })
  .meta({ id: "ServerInfo" });

export const serverRoutes = [
  defineRoute({
    method: "get",
    path: "/server",
    operationId: "getServerInfo",
    summary: "Say which release of the server is running",
    description:
      "The server's release, the commit it was built from, and the API's version. Only for administrators.",
    tags: ["Server"],
    access: "admin",
    responses: {
      200: { description: "The server's release.", body: serverInfoSchema },
    },
    handle(req, res) {
      res.json({
        version: serverVersion(),
        commit: runningCommit(),
        apiVersion: API_VERSION,
      });
    },
  }),
];

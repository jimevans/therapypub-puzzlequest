// The server itself: which release is running, for administrators' screens.
import { z } from "zod";
import { isRelease, runningCommit, serverVersion } from "../../version.js";
import { API_VERSION } from "./openapi.js";
import { defineRoute } from "./route.js";

/** Which release of the server is running. */
export const serverInfoSchema = z
  .object({
    version: z.string().meta({
      description:
        'The server\'s version, such as "1.6.0", or "unknown". Between releases, as from main, it\'s the last release\'s: see release.',
    }),
    release: z.boolean().meta({
      description:
        "True if the server is that release, built from its tag; false if it's a later commit, or a development copy.",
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
      "The server's version, whether it's that release or a later commit, the commit it was built from, and the API's version. Only for administrators.",
    tags: ["Server"],
    access: "admin",
    responses: {
      200: { description: "The server's release.", body: serverInfoSchema },
    },
    handle(req, res) {
      res.json({
        version: serverVersion(),
        release: isRelease(),
        commit: runningCommit(),
        apiVersion: API_VERSION,
      });
    },
  }),
];

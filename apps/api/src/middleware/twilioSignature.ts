import type { NextFunction, Request, Response } from "express";
import twilio from "twilio";
import { config } from "../config.js";
import { log } from "../logger.js";
import { siteAddresses } from "../siteAddresses.js";

/** The header in which Twilio sends its signature of a webhook request. */
export const TWILIO_SIGNATURE_HEADER = "x-twilio-signature";

/**
 * Rejects webhook requests that weren't sent by Twilio. Twilio signs each
 * request with the account's auth token, over the URL it called and the
 * form fields it sent. That URL is the one configured in the Twilio console,
 * which is rebuilt here from PQ_INFRASTRUCTURE_URL or PQ_BASE_URL, so one of
 * them must match it. Requests are rejected when the auth token or base URL
 * isn't configured. A rejected request is answered with a bare 403, which
 * tells its sender nothing.
 * @param req the request
 * @param res the response
 * @param next the next handler
 */
export function requireTwilioSignature(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!config.PQ_TWILIO_AUTH_TOKEN || !config.PQ_BASE_URL) {
    log().error(
      { event: "webhook-refused", reason: "not-configured" },
      "refused a Twilio webhook: PQ_TWILIO_AUTH_TOKEN and PQ_BASE_URL must be set to check its signature"
    );
    res.status(403).type("text").send("Forbidden");
    return;
  }
  const signature = req.get(TWILIO_SIGNATURE_HEADER);
  const authToken = config.PQ_TWILIO_AUTH_TOKEN;
  if (
    !signature ||
    !siteAddresses().some((address) =>
      twilio.validateRequest(
        authToken,
        signature,
        new URL(req.originalUrl, address).href,
        req.body ?? {}
      )
    )
  ) {
    log().warn(
      { event: "webhook-refused", reason: "bad-signature" },
      "refused a Twilio webhook without a valid signature"
    );
    res.status(403).type("text").send("Forbidden");
    return;
  }
  next();
}

import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { infrastructureAddress } from "../siteAddresses.js";

/**
 * Says whether a request is a browser opening a page: a navigation, by its
 * Sec-Fetch-Mode, or for browsers that don't send that, one asking for HTML.
 * The apps' API calls and the service worker's fetches are neither.
 * @param req the request
 * @returns true for a page
 */
function isPageVisit(req: Request): boolean {
  const mode = req.get("sec-fetch-mode");
  return mode === undefined
    ? (req.get("accept") ?? "").includes("text/html")
    : mode === "navigate";
}

/**
 * Sends visitors who open a page on the infrastructure address
 * (PQ_INFRASTRUCTURE_URL), from an old bookmark or a printed QR code, to the
 * same page on the website (PQ_BASE_URL). The apps' API calls and Twilio's
 * webhooks on that address are answered as usual.
 * @param req the request
 * @param res the response
 * @param next the next handler
 */
export function redirectInfrastructureVisits(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const infrastructure = infrastructureAddress();
  if (
    infrastructure === undefined ||
    req.get("host") !== infrastructure.host ||
    (req.method !== "GET" && req.method !== "HEAD") ||
    req.path.startsWith("/api/") ||
    !isPageVisit(req)
  ) {
    next();
    return;
  }
  // Joined as text, not resolved as a URL, so that a path such as
  // "//evil.example" stays a path on the website.
  const site = new URL(config.PQ_BASE_URL ?? "").origin;
  res.redirect(301, `${site}${req.originalUrl}`);
}

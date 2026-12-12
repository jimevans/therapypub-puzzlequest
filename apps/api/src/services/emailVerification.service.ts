import { createHash, randomBytes } from "crypto";
import { config } from "../config.js";
import { log } from "../logger.js";
import { EmailVerificationModel } from "../models/emailVerification.model.js";
import { UserModel } from "../models/user.model.js";
import type { ServiceResult } from "../types.js";
import * as EmailService from "./email.service.js";

export const VERIFICATION_TOKEN_LIFETIME_HOURS = 24;

const ONE_DAY = 24 * 60 * 60 * 1000;

/**
 * The verification emails sent in the current day, which starts with the
 * first one sent after the last day ended. Kept by this process, as the
 * rate limits are.
 */
const today = { startedAt: 0, sent: 0, warned: false };

/**
 * Takes one of the day's verification emails (PQ_VERIFICATION_EMAILS_PER_DAY),
 * if any are left. The first time none are, it's logged as a warning: it may
 * mean a flood of sign-ups.
 * @returns true if one may be sent
 */
function takeDailyEmail(): boolean {
  const now = Date.now();
  if (now - today.startedAt >= ONE_DAY) {
    Object.assign(today, { startedAt: now, sent: 0, warned: false });
  }
  if (today.sent >= config.PQ_VERIFICATION_EMAILS_PER_DAY) {
    if (!today.warned) {
      today.warned = true;
      log().warn(
        {
          event: "verification-emails-limited",
          limit: config.PQ_VERIFICATION_EMAILS_PER_DAY,
        },
        "the day's verification emails have run out"
      );
    }
    return false;
  }
  today.sent += 1;
  return true;
}

/** Starts a new day of verification emails, for tests. */
export function resetDailyEmails(): void {
  Object.assign(today, { startedAt: 0, sent: 0, warned: false });
}

/**
 * Hashes an email verification token for storage and lookup.
 * @param token the verification token
 * @returns the hex-encoded SHA-256 hash of the token
 */
export function hashVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Emails a user a link to verify their address, replacing any link sent
 * before. Does nothing for a user whose address is already verified.
 * @param userName the user name
 * @returns a success result, or an error result
 */
export async function sendVerificationEmail(
  userName: string
): Promise<ServiceResult<undefined>> {
  if (!config.PQ_BASE_URL) {
    return {
      status: "error",
      statusCode: 500,
      message: "PQ_BASE_URL must be configured to send verification links",
    };
  }
  const user = await UserModel.findOne({ userName }).lean();
  if (user === null) {
    return {
      status: "error",
      statusCode: 404,
      reason: "not-found",
      message: `No user with user name ${userName} found`,
    };
  }
  if (user.emailVerifiedAt) {
    return { status: "success", statusCode: 200 };
  }
  if (!takeDailyEmail()) {
    return {
      status: "error",
      statusCode: 429,
      reason: "too-many-requests",
      message:
        "Too many verification emails have been sent today; please try again tomorrow",
    };
  }
  const token = randomBytes(32).toString("base64url");
  await EmailVerificationModel.deleteMany({ userId: user._id });
  await EmailVerificationModel.create({
    userId: user._id,
    email: user.email,
    tokenHash: hashVerificationToken(token),
    expiresAt: new Date(
      Date.now() + VERIFICATION_TOKEN_LIFETIME_HOURS * 60 * 60 * 1000
    ),
  });
  const link = new URL("/user/email/verify", config.PQ_BASE_URL);
  link.searchParams.set("token", token);
  return await EmailService.sendEmail({
    to: user.email,
    subject: "Verify your Quest Offscreen email address",
    text: [
      `Hello ${user.displayName || user.userName},`,
      "",
      "Please confirm that this is your email address by following this link:",
      "",
      link.href,
      "",
      `The link works for ${VERIFICATION_TOKEN_LIFETIME_HOURS} hours. If you didn't sign up for Quest Offscreen, you can ignore this email.`,
    ].join("\n"),
  });
}

/**
 * Sends a verification email, logging a failure rather than reporting it,
 * for actions that shouldn't fail because email couldn't be sent, such as
 * signing up.
 * @param userName the user name
 */
export async function trySendVerificationEmail(
  userName: string
): Promise<void> {
  const result = await sendVerificationEmail(userName);
  if (result.status === "error") {
    log().error({ reason: result.message }, "verification email not sent");
  }
}

/**
 * Verifies a user's email address with the token from a verification link.
 * A token works once, until it expires, and only while the user's address
 * is still the one it was sent to.
 * @param token the verification token
 * @returns a success result, or an error result for an invalid token
 */
export async function verifyEmail(
  token: string
): Promise<ServiceResult<undefined>> {
  const invalid: ServiceResult<undefined> = {
    status: "error",
    statusCode: 400,
    reason: "invalid-link",
    message:
      "This verification link is invalid or has expired. Sign in to send a new one.",
  };
  const verification = await EmailVerificationModel.findOneAndDelete({
    tokenHash: hashVerificationToken(token),
    expiresAt: { $gt: new Date() },
  }).lean();
  if (verification === null) {
    return invalid;
  }
  const updated = await UserModel.updateOne(
    { _id: verification.userId, email: verification.email },
    // An account whose address has been proved is never removed as unused,
    // even if its address changes later and the new one isn't verified.
    { $set: { emailVerifiedAt: new Date(), keep: true } }
  );
  return updated.matchedCount === 1
    ? { status: "success", statusCode: 200 }
    : invalid;
}

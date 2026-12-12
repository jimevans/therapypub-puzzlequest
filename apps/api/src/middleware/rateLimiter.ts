import {
  type RateLimitExceededEventHandler,
  ipKeyGenerator,
  rateLimit,
} from "express-rate-limit";
import { Problems, sendProblem } from "../api/problems.js";
import { config } from "../config.js";
import { log } from "../logger.js";
import * as UserService from "../services/user.service.js";

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

/**
 * Answers a request over its limit. The RateLimit headers say when to try
 * again.
 */
const handler: RateLimitExceededEventHandler = (req, res) => {
  log().warn({ event: "rate-limited" }, "too many requests");
  sendProblem(
    res,
    Problems.tooManyRequests,
    "Too many requests; please try again later"
  );
};

/**
 * Limits failed sign-in attempts at one account from one network address.
 * Players at a venue share an address, so this is per account: one player's
 * mistakes don't lock out the others. An account can be named by user name
 * or email address, and both count together, so switching between them
 * gains no extra tries; text naming no account counts by itself.
 */
export const loginRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: async (req) => {
    const typed = String(req.body?.userName ?? "")
      .trim()
      .toLowerCase();
    const found = await UserService.getUserBySignInName(typed);
    const account =
      found.status === "success" ? `user:${found.data.id}` : `name:${typed}`;
    return `${ipKeyGenerator(req.ip ?? "")}:${account}`;
  },
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits failed sign-in attempts from one network address across all user
 * names, which stops someone trying a password against many accounts. It is
 * high enough for a venue full of players sharing an address.
 */
export const loginAddressRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 100,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits wrong guesses at a user's current password when changing it. It is
 * keyed by user rather than by IP address, because players at a venue often
 * share one network, and one player's mistakes mustn't lock out the others.
 * Must run after authorization.
 */
export const passwordChangeRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.user?.userName ?? "",
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits wrong current passwords given to change one's own email address,
 * as passwordChangeRateLimiter does for changing the password. Only those
 * count, not other mistakes in a profile, such as a phone number that isn't
 * valid. Keyed by user. Must run after authorization.
 */
export const emailChangeRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 5,
  skipSuccessfulRequests: true,
  // Changing a user can fail with 422 only for an incorrect password.
  requestWasSuccessful: (_req, res) => res.statusCode !== 422,
  keyGenerator: (req) => req.user?.userName ?? "",
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits sign-ups from one network address. Each sends a verification email
 * to the address given, so a script signing up without limit could flood
 * strangers' inboxes from the site's domain, and use up the email service's
 * daily allowance, stopping real players' emails. It is high enough for a
 * group signing up together on a venue's network. An administrator
 * creating users isn't limited.
 */
export const signUpRateLimiter = rateLimit({
  windowMs: ONE_HOUR,
  limit: 20,
  skip: (req) => UserService.getLoggedInUser(req.user)?.isAdmin() ?? false,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits sign-ups from every network address together
 * (PQ_SIGN_UPS_PER_HOUR), so a script switching between many addresses
 * can't make accounts without end. While it's reached, no one can sign up,
 * so it's logged as a warning: it may mean an attack. An administrator
 * creating users isn't limited. It comes after signUpRateLimiter, so one
 * address's refused sign-ups don't use up everyone's.
 */
export const signUpTotalRateLimiter = rateLimit({
  windowMs: ONE_HOUR,
  // Read each time, so a test can change it.
  limit: () => config.PQ_SIGN_UPS_PER_HOUR,
  keyGenerator: () => "everyone",
  skip: (req) => UserService.getLoggedInUser(req.user)?.isAdmin() ?? false,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => {
    log().warn(
      { event: "sign-ups-limited", limit: config.PQ_SIGN_UPS_PER_HOUR },
      "sign-ups from every address reached their hourly limit"
    );
    sendProblem(
      res,
      Problems.tooManyRequests,
      "Too many people are signing up right now; please try again later"
    );
  },
});

/**
 * Limits requests for a reset link for one account, named by user name or
 * email address, from anywhere, so the form can't be used to flood
 * someone's inbox. The answer is the same whether or not the account
 * exists, so counting by account reveals nothing. The cost: someone could
 * keep an account from getting a link for up to an hour.
 */
export const passwordResetRequestRateLimiter = rateLimit({
  windowMs: ONE_HOUR,
  limit: 3,
  keyGenerator: (req) =>
    String(req.body?.identifier ?? "")
      .trim()
      .toLowerCase(),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits requests for reset links from one network address across all
 * accounts, which stops one address working through a list of them. It is
 * high enough for a venue full of players sharing an address.
 */
export const passwordResetRequestAddressRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 50,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits failed password resets from one network address: expired or used
 * links, and passwords that aren't allowed. Successes don't count, so a venue
 * full of players can all reset. The token is too random to guess, so this
 * only stops abuse.
 */
export const passwordResetRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits failed puzzle activation attempts by a single user. It is keyed by
 * user rather than by IP address, because players at a venue often share one
 * network. Must run after requireUser.
 */
export const activationRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 20,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.user?.userName ?? "",
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits wrong join codes by a single user. A player joins a team by its code
 * alone, so any team's code works, and this stops trying codes until one does.
 * Keyed by user, like activationRateLimiter. Must run after requireUser.
 */
export const joinCodeRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.user?.userName ?? "",
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits wrong guesses at puzzle solutions by a single user. Wrong answers
 * are part of play, so the limit is generous; it stops guessing by script.
 * Keyed by user, like activationRateLimiter. Must run after requireUser.
 */
export const solutionRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 60,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.user?.userName ?? "",
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits failed attempts to verify an email address from one network
 * address. Players at a venue share an address, so it is generous; tokens
 * are random enough that guessing one isn't practical anyway.
 */
export const emailVerificationRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits how many live-update tickets one network address can ask for. Each
 * connection needs one and a venue shares an address, so it is generous; it
 * stops a script filling the database with them.
 */
export const liveTicketRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 600,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

/**
 * Limits how often a verification email can be sent for one account, so
 * the button can't be used to flood someone's inbox.
 */
export const verificationEmailRateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  limit: 3,
  // In lower case, as user names are kept, so changing its case doesn't get
  // around the limit.
  keyGenerator: (req) => String(req.params.userName ?? "").toLowerCase(),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { environmentFile } from "./paths.js";

/**
 * Wraps a schema so that a missing or blank environment variable is treated
 * as unset, which lets `.optional()` and `.default()` apply to lines such as
 * `PQ_TRUST_PROXY=` in a .env file.
 * @param schema the schema for the variable's value
 * @returns the wrapped schema
 */
function setting<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    schema
  );
}

/**
 * Converts PQ_TRUST_PROXY to the value Express expects for "trust proxy":
 * a hop count (e.g. "1"), true for "true", or a named or IP value such as
 * "loopback".
 * @param value the configured value
 * @returns the Express setting
 */
function parseTrustProxy(
  value: string | undefined
): number | boolean | string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === "true") {
    return true;
  }
  const hops = Number(value);
  return Number.isInteger(hops) ? hops : value;
}

/**
 * Checks that text is a private key of the given type in PEM form, which
 * signing needs, so that a key mangled in pasting stops the server starting
 * instead of failing every notification.
 * @param pem the key's text
 * @param type the kind of key expected: ec for Apple's, rsa for Google's
 * @returns true if it can be read and is of that type
 */
function isPrivateKey(pem: string, type: "ec" | "rsa"): boolean {
  try {
    return createPrivateKey(pem).asymmetricKeyType === type;
  } catch {
    return false;
  }
}

/**
 * A setting naming Apple's .p8 signing key file, read and checked to be one.
 * @returns the setting's schema: the file's path and contents, if set
 */
function apnsKeyFile() {
  return z
    .string()
    .optional()
    .transform((path, context) => {
      if (path === undefined) {
        return undefined;
      }
      const key = readSettingFile(path, context);
      if (key === undefined) {
        return z.NEVER;
      }
      if (!isPrivateKey(key, "ec")) {
        context.addIssue({
          code: "custom",
          message: `must be Apple's .p8 key file; ${path} isn't one`,
        });
        return z.NEVER;
      }
      return { path, key };
    });
}

/** The parts of a Firebase service account's JSON key that sending uses. */
const fcmServiceAccountSchema = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z
    .string()
    .refine((key) => isPrivateKey(key, "rsa"), "isn't a readable RSA key"),
  token_uri: z.url().default("https://oauth2.googleapis.com/token"),
});

/** A Firebase service account's key, as sending uses it. */
export type FcmServiceAccount = z.infer<typeof fcmServiceAccountSchema>;

/**
 * Reads a file a setting names, such as a signing key, adding an issue to
 * the setting if it can't be read.
 * @param path the file's path; a relative one is relative to the server's
 *  working directory
 * @param context the setting's validation, to add the issue to
 * @returns the file's contents, or undefined if it can't be read
 */
function readSettingFile(
  path: string,
  context: z.RefinementCtx
): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    context.addIssue({
      code: "custom",
      message:
        code === "ENOENT"
          ? `names ${path}, which doesn't exist`
          : `names ${path}, which can't be read (${code ?? String(err)})`,
    });
    return undefined;
  }
}

/**
 * Parses JSON, giving undefined instead of throwing for malformed text.
 * @param json the text
 * @returns the value, or undefined
 */
function parseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

const configSchema = z
  .object({
    // "development" disables secure cookies and logs emails to the console
    // when SMTP is not configured.
    PQ_RUNTIME_ENVIRONMENT: setting(z.string().default("production")),
    PQ_PORT: setting(z.coerce.number().int().min(1).max(65535).default(3000)),
    PQ_MONGODB_URI: setting(
      z
        .string({ error: "is required" })
        .regex(
          /^mongodb(\+srv)?:\/\//,
          "must be a mongodb:// or mongodb+srv:// connection string"
        )
    ),
    PQ_BASE_URL: setting(z.url("must be a URL").optional()),
    PQ_TRUST_PROXY: setting(z.string().optional().transform(parseTrustProxy)),
    // The least severe entries the log keeps.
    PQ_LOG_LEVEL: setting(
      z
        .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"], {
          error:
            "must be one of fatal, error, warn, info, debug, trace, or silent",
        })
        .default("info")
    ),

    // Sign-ups an hour from every network address together, besides each
    // address's own limit, so a script using many addresses can't make
    // accounts without end. Administrators creating users don't count.
    PQ_SIGN_UPS_PER_HOUR: setting(z.coerce.number().int().min(1).default(200)),
    // Verification emails a day, kept below what the email service allows
    // so a flood of sign-ups can't use it all and stop other emails, such
    // as password reset links.
    PQ_VERIFICATION_EMAILS_PER_DAY: setting(
      z.coerce.number().int().min(1).default(80)
    ),
    // "true" removes unused accounts once a day: a player's account whose
    // email address was never verified, after PQ_UNUSED_ACCOUNT_DAYS, if it
    // isn't kept, in no team or quest but its own unplayed template copies,
    // and has done nothing in a quest. See the README's "Unused accounts".
    PQ_REMOVE_UNUSED_ACCOUNTS: setting(
      z
        .enum(["true", "false"], { error: 'must be "true" or "false"' })
        .default("false")
        .transform((value) => value === "true")
    ),
    PQ_UNUSED_ACCOUNT_DAYS: setting(z.coerce.number().int().min(1).default(7)),

    PQ_SMTP_HOST: setting(z.string().optional()),
    PQ_SMTP_PORT: setting(
      z.coerce.number().int().min(1).max(65535).default(587)
    ),
    PQ_SMTP_SECURE: setting(
      z
        .enum(["true", "false"], { error: 'must be "true" or "false"' })
        .default("false")
        .transform((value) => value === "true")
    ),
    PQ_SMTP_USER: setting(z.string().optional()),
    PQ_SMTP_PASSWORD: setting(z.string().optional()),
    PQ_EMAIL_FROM: setting(z.string().optional()),

    PQ_TWILIO_ACCOUNT_SID: setting(z.string().optional()),
    PQ_TWILIO_AUTH_TOKEN: setting(z.string().optional()),
    PQ_TWILIO_MESSAGING_SERVICE_ID: setting(z.string().optional()),

    // Push notifications to the iOS app, through Apple's service (APNs): the
    // path to the signing key's .p8 file, its key ID, the Apple Developer
    // team's ID, and the app's bundle ID. All four, or none, which turns
    // sending to iPhones off.
    PQ_APNS_KEY_FILE: setting(apnsKeyFile()),
    PQ_APNS_KEY_ID: setting(z.string().optional()),
    PQ_APNS_TEAM_ID: setting(z.string().optional()),
    PQ_APNS_BUNDLE_ID: setting(z.string().optional()),
    // Apple's keys can be limited to one environment. If the key above is
    // limited to production (App Store and TestFlight apps), the sandbox
    // (apps built and run from Xcode) needs its own: its .p8 file and key
    // ID, both or neither. Unset, the key above signs for both.
    PQ_APNS_SANDBOX_KEY_FILE: setting(apnsKeyFile()),
    PQ_APNS_SANDBOX_KEY_ID: setting(z.string().optional()),
    // Push notifications to the Android app, through Firebase Cloud
    // Messaging: the path to a Firebase service account's JSON key file.
    // Unset, sending to Android phones is off.
    PQ_FCM_SERVICE_ACCOUNT_FILE: setting(
      z
        .string()
        .optional()
        .transform((path, context) => {
          if (path === undefined) {
            return undefined;
          }
          const json = readSettingFile(path, context);
          if (json === undefined) {
            return z.NEVER;
          }
          const parsed = fcmServiceAccountSchema.safeParse(parseJson(json));
          if (!parsed.success) {
            const keyUnreadable = parsed.error.issues.some(
              (issue) =>
                issue.path[0] === "private_key" && issue.code === "custom"
            );
            context.addIssue({
              code: "custom",
              message: keyUnreadable
                ? `must be a Firebase service account's JSON key file; the private_key in ${path} isn't a readable RSA key`
                : `must be a Firebase service account's JSON key file, with project_id, client_email, and private_key; ${path} isn't one`,
            });
            return z.NEVER;
          }
          return { path, account: parsed.data };
        })
    ),

    // Where uploaded puzzle media is kept. Unset, it's the storage/puzzleData
    // folder on this server. Set, it's a bucket in an S3-compatible service
    // (Amazon S3, Cloudflare R2, Backblaze B2, Google Cloud Storage…), and
    // /puzzleData/NAME redirects to the file at PQ_MEDIA_PUBLIC_URL. The
    // bucket, region, access key ID and secret, and public URL are all
    // required together.
    PQ_MEDIA_S3_BUCKET: setting(z.string().optional()),
    // The bucket's region, such as us-east-1; Cloudflare R2's is "auto".
    PQ_MEDIA_S3_REGION: setting(z.string().optional()),
    // The service's address, for any service but Amazon S3, such as
    // https://ACCOUNT.r2.cloudflarestorage.com. Unset, it's Amazon S3.
    PQ_MEDIA_S3_ENDPOINT: setting(z.url("must be a URL").optional()),
    PQ_MEDIA_S3_ACCESS_KEY_ID: setting(z.string().optional()),
    PQ_MEDIA_S3_SECRET_ACCESS_KEY: setting(z.string().optional()),
    // A folder in the bucket to keep the files in, such as media; unset,
    // they're at the bucket's top.
    PQ_MEDIA_S3_PREFIX: setting(
      z
        .string()
        .regex(
          /^[^/]+(\/[^/]+)*$/,
          "must be a folder name, such as media or site/media, without slashes at either end"
        )
        .optional()
    ),
    // The public address the bucket's files are read from, such as
    // https://media.questoffscreen.com: a file's address is this, then its
    // key in the bucket.
    PQ_MEDIA_PUBLIC_URL: setting(
      z
        .url("must be a URL")
        .regex(/^https?:\/\//, "must be an http or https URL")
        .transform((url) => url.replace(/\/+$/, ""))
        .optional()
    ),
  })
  .superRefine((settings, context) => {
    if (settings.PQ_SMTP_HOST && !settings.PQ_EMAIL_FROM) {
      context.addIssue({
        code: "custom",
        path: ["PQ_EMAIL_FROM"],
        message: "is required when PQ_SMTP_HOST is set",
      });
    }
    const apns = [
      "PQ_APNS_KEY_FILE",
      "PQ_APNS_KEY_ID",
      "PQ_APNS_TEAM_ID",
      "PQ_APNS_BUNDLE_ID",
    ] as const;
    const sandbox = [
      "PQ_APNS_SANDBOX_KEY_FILE",
      "PQ_APNS_SANDBOX_KEY_ID",
    ] as const;
    if ([...apns, ...sandbox].some((name) => settings[name])) {
      for (const name of apns.filter((name) => !settings[name])) {
        context.addIssue({
          code: "custom",
          path: [name],
          message: "is required when any PQ_APNS_ setting is set",
        });
      }
    }
    const media = [
      "PQ_MEDIA_S3_BUCKET",
      "PQ_MEDIA_S3_REGION",
      "PQ_MEDIA_S3_ACCESS_KEY_ID",
      "PQ_MEDIA_S3_SECRET_ACCESS_KEY",
      "PQ_MEDIA_PUBLIC_URL",
    ] as const;
    const mediaOptional = [
      "PQ_MEDIA_S3_ENDPOINT",
      "PQ_MEDIA_S3_PREFIX",
    ] as const;
    if ([...media, ...mediaOptional].some((name) => settings[name])) {
      for (const name of media.filter((name) => !settings[name])) {
        context.addIssue({
          code: "custom",
          path: [name],
          message: "is required when any PQ_MEDIA_ setting is set",
        });
      }
    }
    if (sandbox.some((name) => settings[name])) {
      for (const name of sandbox.filter((name) => !settings[name])) {
        context.addIssue({
          code: "custom",
          path: [name],
          message: "is required when any PQ_APNS_SANDBOX_ setting is set",
        });
      }
    }
  });

/** The validated application configuration. */
export type Config = z.infer<typeof configSchema>;

/**
 * Validates configuration settings and converts them to their typed values.
 * @param environment the raw settings, usually process.env
 * @returns the validated configuration
 * @throws {Error} if any setting is missing or invalid; the message lists
 *  every problem
 */
export function parseConfig(
  environment: Record<string, string | undefined>
): Config {
  const result = configSchema.safeParse(environment);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join(".")} ${issue.message}`
    );
    throw new Error(
      `Invalid Quest Offscreen configuration:\n${problems.join("\n")}\n` +
        "See apps/api/.env.example for the available settings."
    );
  }
  return result.data;
}

// Settings come from environment variables, with apps/api/.env (if present) filling
// in any that are not set. Tests supply their own settings (see
// vitest.config.js), so a developer's .env never affects them.
/** Where the settings came from, for the log when the server starts. */
export let configSource = "process.env";
if (process.env.NODE_ENV !== "test") {
  // Node's own .env reader, which leaves variables already set alone. There
  // may be no file: the Docker server passes its settings as variables.
  try {
    process.loadEnvFile(environmentFile);
    configSource = `${environmentFile} and process.env`;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
}

export const config: Config = parseConfig(process.env);

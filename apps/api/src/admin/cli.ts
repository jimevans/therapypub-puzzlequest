// Administration commands, run with Node from the server's compiled code:
//
//   node apps/api/dist/admin/cli.js promote USERNAME
//   node apps/api/dist/admin/cli.js remove-unused-accounts [--preview]
//
// promote makes a user who has signed up an administrator, which is how a new
// site gets its first one. It signs the user out everywhere, so their next
// sign-in has the new role. See the README's "Making an administrator".
//
// remove-unused-accounts removes unused accounts now, as the server does once
// a day when PQ_REMOVE_UNUSED_ACCOUNTS is "true", after PQ_UNUSED_ACCOUNT_DAYS.
// With --preview, it lists them, and why each is unused, and removes nothing.
// See the README's "Unused accounts".
//
// The database comes from PQ_MONGODB_URI, so the commands can run on the
// server, or on another computer against the same database.
import mongoose from "mongoose";
import { runIfStarted } from "../command.js";
import { config } from "../config.js";
import { AuthorizationLevel, UserModel } from "../models/user.model.js";
import * as UnusedAccounts from "../services/unusedAccounts.service.js";
import * as UserService from "../services/user.service.js";

const USAGE =
  "Usage: promote USERNAME\n       remove-unused-accounts [--preview]";

/**
 * Writes a line for whoever runs the command.
 * @param line the line
 */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * Makes a user an administrator.
 * @param userName the user's name, in any case
 * @returns the exit code
 */
async function promote(userName: string): Promise<number> {
  const name = userName.toLowerCase();
  const user = await UserModel.findOne({ userName: name }).lean();
  if (!user) {
    process.stderr.write(
      `There's no user named ${name}. Sign up on the site first, then promote that user.\n`
    );
    return 1;
  }
  if (user.authorizationLevel >= AuthorizationLevel.ADMIN) {
    say(`${name} is already an administrator.`);
    return 0;
  }
  const result = await UserService.updateUser(name, {
    authorizationLevel: AuthorizationLevel.ADMIN,
  });
  if (result.status === "error") {
    process.stderr.write(`${result.message}\n`);
    return 1;
  }
  say(`${name} is now an administrator. They'll need to sign in again.`);
  return 0;
}

/**
 * Describes an unused account, for the list.
 * @param account the account
 * @returns its line
 */
function describe(account: UnusedAccount): string {
  const copies = account.copies.length
    ? `, with its unplayed ${account.copies.length === 1 ? "copy" : "copies"} ${account.copies.join(", ")}`
    : "";
  return `  ${account.userName}, made ${account.madeAt.toISOString().slice(0, 10)}${copies}`;
}

type UnusedAccount = UnusedAccounts.UnusedAccount;

/**
 * Removes unused accounts, or lists them.
 * @param preview true to list them and remove nothing
 * @returns the exit code
 */
async function removeUnusedAccounts(preview: boolean): Promise<number> {
  const days = config.PQ_UNUSED_ACCOUNT_DAYS;
  const why =
    `Unused: a player's account, its email address not verified after ${days} days, ` +
    "not kept, in no team, in no quest but its own copies of templates, and having done nothing in a quest.";
  const accounts = preview
    ? await UnusedAccounts.findUnusedAccounts(new Date(), days)
    : await UnusedAccounts.removeUnusedAccounts(new Date(), days);
  if (accounts.length === 0) {
    say(`There are no unused accounts. ${why}`);
    return 0;
  }
  const count = `${accounts.length} unused ${accounts.length === 1 ? "account" : "accounts"}`;
  say(preview ? `${count} would be removed:` : `Removed ${count}:`);
  accounts.forEach((account) => say(describe(account)));
  say(why);
  if (preview) {
    say("Nothing was removed.");
  }
  return 0;
}

/**
 * Runs a command.
 * @param args the command line, after the script
 * @returns the exit code
 */
export async function run(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  const usage = () => {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  };
  const isPromote = command === "promote" && rest.length === 1;
  const isRemove =
    command === "remove-unused-accounts" &&
    (rest.length === 0 || (rest.length === 1 && rest[0] === "--preview"));
  if (!isPromote && !isRemove) {
    return usage();
  }
  await mongoose.connect(config.PQ_MONGODB_URI);
  try {
    return isPromote
      ? await promote(rest[0] as string)
      : await removeUnusedAccounts(rest[0] === "--preview");
  } finally {
    await mongoose.connection.close();
  }
}

await runIfStarted(import.meta.filename, run);

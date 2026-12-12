// Removing unused accounts: players' accounts that were made and never used,
// such as those a script makes by signing up again and again. Anyone may sign
// up, so without this they would pile up. See the README's "Unused accounts".
import { Types } from "mongoose";
import { config } from "../config.js";
import { log } from "../logger.js";
import { QuestModel } from "../models/quest.model.js";
import { QuestEventModel } from "../models/questEvent.model.js";
import {
  AuthorizationLevel,
  TeamModel,
  UserModel,
} from "../models/user.model.js";
import * as QuestService from "./quest.service.js";
import * as UserService from "./user.service.js";

const ONE_DAY = 24 * 60 * 60 * 1000;

/** How many accounts are looked at together. */
const BATCH_SIZE = 500;

/** An unused account, and what removing it removes with it. */
export interface UnusedAccount {
  /** The account's user name. */
  userName: string;
  /** When the account was made. */
  madeAt: Date;
  /** The names of its own copies of templates, removed with it. */
  copies: string[];
}

/**
 * Finds the unused accounts. An account is unused if all of these are true:
 * it's a player's; its email address isn't verified; it was made more than
 * the given number of days ago; it isn't kept (see the user model's keep);
 * it's in no team; it's in no quest but its own copies of templates; and
 * it has done nothing in a quest, by its user name in the quest event log
 * or by answering a challenge. Stops that activate themselves, and copies
 * that start themselves, aren't something the player did.
 * @param now the time to count from
 * @param days how many days an account may stay unused
 * @param userNames only these accounts, to look at them again; all if
 *  omitted
 * @returns the unused accounts, oldest first
 */
export async function findUnusedAccounts(
  now: Date,
  days: number,
  userNames?: string[]
): Promise<UnusedAccount[]> {
  // An ID starts with the time it was made, in seconds.
  const madeBefore = Types.ObjectId.createFromTime(
    Math.floor((now.getTime() - days * ONE_DAY) / 1000)
  );
  const candidates = await UserModel.find(
    {
      _id: { $lt: madeBefore },
      // Matches an unset field too.
      emailVerifiedAt: null,
      keep: { $ne: true },
      authorizationLevel: { $lt: AuthorizationLevel.STAFF },
      ...(userNames ? { userName: { $in: userNames } } : {}),
    },
    { userName: 1 }
  )
    .sort({ _id: 1 })
    .lean();
  const unused: UnusedAccount[] = [];
  for (let start = 0; start < candidates.length; start += BATCH_SIZE) {
    unused.push(
      ...(await unusedOf(candidates.slice(start, start + BATCH_SIZE)))
    );
  }
  return unused;
}

/**
 * Picks out the accounts, of those that might be unused, that are: those in
 * no team, in no quest but their own copies of templates, and having done
 * nothing in a quest.
 * @param candidates the accounts
 * @returns the unused ones, in the same order
 */
async function unusedOf(
  candidates: { _id: Types.ObjectId; userName: string }[]
): Promise<UnusedAccount[]> {
  const ids = candidates.map(({ _id }) => _id);
  const used = new Set<string>(
    (await TeamModel.distinct("memberIds", { memberIds: { $in: ids } })).map(
      String
    )
  );
  const copies = new Map<string, string[]>();
  const quests = await QuestModel.find(
    { "entries.assignee.id": { $in: ids } },
    {
      name: 1,
      fromTemplate: 1,
      "entries.assignee": 1,
      "entries.challenge.answeredBy": 1,
    }
  ).lean();
  for (const quest of quests) {
    const ownCopy = Boolean(quest.fromTemplate) && quest.entries.length === 1;
    for (const entry of quest.entries) {
      if (entry.assignee?.kind !== "user") {
        continue;
      }
      const id = String(entry.assignee.id);
      if (ownCopy) {
        copies.set(id, [...(copies.get(id) ?? []), quest.name]);
      } else {
        used.add(id);
      }
      if (entry.challenge?.answeredBy) {
        used.add(String(entry.challenge.answeredBy));
      }
    }
  }
  const actors = new Set(
    await QuestEventModel.distinct("actor", {
      actor: { $in: candidates.map(({ userName }) => userName) },
    })
  );
  return candidates
    .filter(
      ({ _id, userName }) => !used.has(String(_id)) && !actors.has(userName)
    )
    .map(({ _id, userName }) => ({
      userName,
      madeAt: _id.getTimestamp(),
      copies: copies.get(String(_id)) ?? [],
    }));
}

/**
 * Removes the unused accounts, with their own copies of templates. Each is
 * looked at again just before it's removed, in case it has been used since
 * it was found. Each removal is logged, and so are the totals.
 * @param now the time to count from
 * @param days how many days an account may stay unused
 * @returns the accounts removed
 */
export async function removeUnusedAccounts(
  now: Date,
  days: number
): Promise<UnusedAccount[]> {
  const removed: UnusedAccount[] = [];
  for (const { userName } of await findUnusedAccounts(now, days)) {
    const [account] = await findUnusedAccounts(now, days, [userName]);
    if (!account) {
      continue;
    }
    for (const copy of account.copies) {
      await QuestService.deleteQuest(copy);
    }
    const deleted = await UserService.deleteUser(userName);
    if (deleted.status === "error") {
      log().error(
        {
          event: "unused-account-not-removed",
          userName,
          reason: deleted.message,
        },
        "couldn't remove an unused account"
      );
      continue;
    }
    log().info(
      { event: "unused-account-removed", userName, copies: account.copies },
      "removed an unused account"
    );
    removed.push(account);
  }
  log().info(
    {
      event: "unused-accounts-removed",
      accounts: removed.length,
      copies: removed.reduce((total, { copies }) => total + copies.length, 0),
    },
    "removed unused accounts"
  );
  return removed;
}

/**
 * Removes unused accounts once a day, starting an hour after the server
 * starts, if PQ_REMOVE_UNUSED_ACCOUNTS is "true". A run that fails is
 * logged, and the next day's runs as usual.
 * @param options when to run; the defaults are for the server
 * @param options.firstAfter how long to wait before the first run, in ms
 * @param options.every how long between runs, in ms
 * @returns a function that stops the runs
 */
export function scheduleUnusedAccountRemoval({
  firstAfter = 60 * 60 * 1000,
  every = ONE_DAY,
}: { firstAfter?: number; every?: number } = {}): () => void {
  if (!config.PQ_REMOVE_UNUSED_ACCOUNTS) {
    return () => {};
  }
  let timer: NodeJS.Timeout;
  // Stopping during a run stops the runs after it too.
  let stopped = false;
  const run = async () => {
    try {
      await removeUnusedAccounts(new Date(), config.PQ_UNUSED_ACCOUNT_DAYS);
    } catch (err) {
      log().error(
        { event: "unused-accounts-failed", err },
        "couldn't remove unused accounts"
      );
    }
    if (!stopped) {
      schedule(every);
    }
  };
  const schedule = (after: number) => {
    timer = setTimeout(() => void run(), after);
    // It doesn't keep the server running when everything else has stopped.
    timer.unref();
  };
  schedule(firstAfter);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

import Twilio from "twilio";
import { config } from "../config.js";
import { QuestModel, QuestStatus } from "../models/quest.model.js";
import * as QuestService from "../services/quest.service.js";
import { TeamModel, UserModel } from "../models/user.model.js";
import * as UserService from "../services/user.service.js";
import * as ChallengeService from "./challenge.service.js";
import * as PushService from "./push.service.js";
import * as SessionService from "./session.service.js";
import * as WebSocketService from "./websocket.service.js";
import type { ServiceResult } from "../types.js";
import { log } from "../logger.js";

/** Twilio's error for a text to a number that has opted out of texts. */
const TWILIO_OPTED_OUT = 21610;

/** How the puzzle master speaks on the phone. */
const PUZZLE_MASTER_VOICE = { voice: "Polly.Emma", language: "en-GB" } as const;

const HIDDEN_NUMBER_REPLY =
  "Congratulations! You have reached the puzzle master. You may have quests awaiting activation, but you have hidden your phone number from caller ID. Please contact an administrator for assistance.";
const STARTED_REPLY =
  "Congratulations! You have reached the puzzle master. Your quest starts now. Sign in to play dot quest off screen dot com, or to the Quest Offscreen mobile app, to begin. Save this number in your contacts, and good luck.";
const NONE_WAITING_REPLY =
  "The puzzle master says you have no quests waiting to start.";
const NOT_STARTED_REPLY =
  "The puzzle master couldn't start your quest just now. Please try again in a few minutes, or contact an administrator for assistance.";

/**
 * What Twilio has sent as the caller's number when the caller withheld it:
 * the words a carrier sends, as digits on a phone's keypad (ANONYMOUS,
 * RESTRICTED, BLOCKED, UNKNOWN, UNAVAILABLE). Twilio now sends the word
 * "anonymous" itself, which isn't a number at all, but may still send these.
 */
const HIDDEN_NUMBER_PLACEHOLDERS = new Set([
  "266696687",
  "7378742833",
  "25625",
  "8656696",
  "86282452253",
]);

/**
 * Whether a caller's number, as Twilio sends it, is hidden: missing, not a
 * phone number (such as "anonymous", in any case), or one of the
 * placeholders for a withheld number.
 * @param from the From that Twilio sent
 * @returns true if the caller can't be known by their number
 */
export function isHiddenNumber(from: string | undefined): boolean {
  if (!from || !/^\+[1-9]\d{1,14}$/.test(from)) {
    return true;
  }
  return HIDDEN_NUMBER_PLACEHOLDERS.has(from.slice(1));
}

/**
 * Starts every entry not yet started in the quests a caller or texter plays
 * (their own, or their team's) that players start by phone, for each user
 * with their number.
 * @param users the users with the caller's or texter's number
 * @param via how they reached the puzzle master, for the log
 * @returns how many entries started, and how many couldn't be
 */
async function startWaitingEntries(
  users: readonly UserService.User[],
  via: "call" | "text"
): Promise<{ started: number; failed: number }> {
  const counts = { started: 0, failed: 0 };
  for (const user of users) {
    const found = await QuestService.findQuests({
      assigneeIds: await user.getAssigneeIds(),
    });
    // An error here means none were found: a database error is thrown.
    if (found.status === "error") {
      continue;
    }
    const notStarted = found.data.filter(
      (quest) => quest.status === QuestStatus.NOT_STARTED
    );
    // Only quests the players start by phone: others wait for staff.
    const byPhone = await QuestService.startedByPhone(
      notStarted.map(({ name }) => name)
    );
    const waiting = notStarted.filter(({ name }) => byPhone.has(name));
    for (const { name, entryId } of waiting) {
      const started = await QuestService.startQuest(name, {}, { entryId });
      if (started.status === "success") {
        counts.started++;
      } else {
        counts.failed++;
        log().error(
          {
            event: `${via}-start-failed`,
            questName: name,
            entryId,
            reason: started.reason,
          },
          `couldn't start a quest for a ${via === "call" ? "caller" : "texter"}`
        );
      }
    }
  }
  return counts;
}

/**
 * Answers an incoming phone call. A known caller's entries that haven't
 * started (their own, or their team's), in quests the players start by
 * phone, are started first, and the caller is
 * then told what happened: so what they hear is true, and the quests have
 * started by the time they hang up. Unknown numbers are rejected. This never
 * fails: if starting goes wrong, the caller is asked to try again, and why is
 * logged.
 * @param initiatingPhoneNumber the caller's number, as Twilio sends it
 * @returns the TwiML reply
 */
export async function respondToVoiceCall(
  initiatingPhoneNumber: string | undefined
): Promise<string> {
  const voiceResponse = new Twilio.twiml.VoiceResponse();
  const say = (text: string) => {
    voiceResponse.say(PUZZLE_MASTER_VOICE, text);
    return voiceResponse.toString();
  };
  if (isHiddenNumber(initiatingPhoneNumber)) {
    return say(HIDDEN_NUMBER_REPLY);
  }
  try {
    const users = await UserService.getUsersByPhoneNumber(
      initiatingPhoneNumber as string
    );
    if (users.status === "error") {
      voiceResponse.reject({ reason: "rejected" });
      return voiceResponse.toString();
    }
    const { started, failed } = await startWaitingEntries(users.data, "call");
    log().info(
      { event: "call-answered", started, failed },
      "answered a call to the puzzle master"
    );
    if (started > 0) {
      return say(STARTED_REPLY);
    }
    return say(failed > 0 ? NOT_STARTED_REPLY : NONE_WAITING_REPLY);
  } catch (err) {
    log().error(
      { event: "call-failed", err },
      "couldn't answer a call to the puzzle master"
    );
    return say(NOT_STARTED_REPLY);
  }
}

/**
 * The keywords carriers require every texting service to honour, as Twilio
 * recognises them by default: a message that is only one of these, in any
 * case, is a request about texting, never an answer. Twilio replies to them
 * itself, and blocks texts to a number that has opted out until it opts in
 * again. YES opts in too, for Twilio, but is left out here, where it is more
 * likely an answer: a message's OptOutType, when Twilio sends one, says so.
 */
const OPT_OUT_KEYWORDS = new Set([
  "STOP",
  "STOPALL",
  "UNSUBSCRIBE",
  "CANCEL",
  "END",
  "QUIT",
  "REVOKE",
  "OPTOUT",
]);
const OPT_IN_KEYWORDS = new Set(["START", "UNSTOP"]);
const HELP_KEYWORDS = new Set(["HELP", "INFO"]);

/** What a text about texting asks for. */
type TextingRequest = "STOP" | "START" | "HELP";

/**
 * Finds what a text asks about texting, if it does.
 * @param body the text, trimmed
 * @param optOutType what Twilio says it asks, when Advanced Opt-Out is on
 * @returns the request, or undefined if the text is something else
 */
function textingRequestOf(
  body: string,
  optOutType: string | undefined
): TextingRequest | undefined {
  const said = (optOutType ?? "").toUpperCase();
  if (said === "STOP" || said === "START" || said === "HELP") {
    return said;
  }
  const word = body.toUpperCase();
  if (OPT_OUT_KEYWORDS.has(word)) return "STOP";
  if (OPT_IN_KEYWORDS.has(word)) return "START";
  if (HELP_KEYWORDS.has(word)) return "HELP";
  return undefined;
}

/**
 * Records whether a phone number's users accept texts, as its owner asked
 * by text, or as Twilio reports.
 * @param phoneNumber the number
 * @param sms true if they accept texts
 * @returns how many users have the number
 */
async function setTextConsent(
  phoneNumber: string,
  sms: boolean
): Promise<number> {
  const updated = await UserModel.updateMany(
    { phone: phoneNumber },
    { $set: { sms } }
  );
  return updated.matchedCount;
}

/** How texts from the puzzle master begin and end, naming the business as registered with the carriers. */
function signed(text: string): string {
  return `From Quest Offscreen by The PuzzleQuest Game\n\n${text}\n\nReply 'STOP' to unsubscribe`;
}

const NOT_REGISTERED_TEXT = "You are not a registered user of this service.";
const NOT_EXPECTED_TEXT =
  "The puzzle master is not expecting to hear from you at this time.";
const ALREADY_ANSWERED_TEXT = "This challenge has already been answered.";
const WRONG_ANSWER_TEXT = "Your response was incorrect.";
const STARTED_TEXT =
  "Your quest starts now! Sign in at play.questoffscreen.com, or in the Quest Offscreen app, to begin. Save this number: the puzzle master texts from it. Good luck.";
const NOT_STARTED_TEXT =
  "The puzzle master couldn't start your quest just now. Please try again in a few minutes, or contact an administrator for assistance.";
const NOT_CHECKED_TEXT =
  "The puzzle master couldn't check your answer just now. Please try again in a few minutes, or contact an administrator for assistance.";

/**
 * Builds the reply to an incoming text message. STOP and START (and the
 * other keywords carriers require) turn the sender's consent to texts off or
 * on, and get no reply of ours, since Twilio sends its own; so does HELP.
 * Any other text answers the challenge the sender's entries in quests in
 * progress (their own, or their team's) are waiting for. This never fails:
 * if checking goes wrong, the sender is asked to try again, and why is
 * logged.
 * @param initiatingPhoneNumber the sender's number in E.164 format, from Twilio
 * @param incomingMessage the text of the message
 * @param optOutType what Twilio says the text asks about texting, if anything
 * @returns the TwiML reply
 */
export async function respondToTextMessage(
  initiatingPhoneNumber: string | undefined,
  incomingMessage: string,
  optOutType?: string
): Promise<string> {
  const messageBody = incomingMessage.trim();
  const messageResponse = new Twilio.twiml.MessagingResponse();
  const reply = (text: string) => {
    messageResponse.message(signed(text));
    return messageResponse.toString();
  };
  if (isHiddenNumber(initiatingPhoneNumber)) {
    return reply(NOT_REGISTERED_TEXT);
  }
  const from = initiatingPhoneNumber as string;
  try {
    const request = textingRequestOf(messageBody, optOutType);
    if (request) {
      const users =
        request === "HELP"
          ? undefined
          : await setTextConsent(from, request === "START");
      log().info(
        { event: "texting-request", request, users },
        "received a request about texting"
      );
      return messageResponse.toString();
    }
    // Any text starts the sender's quests that wait to be started by phone;
    // a quest not started has no challenges for it to answer.
    const senders = await UserService.getUsersByPhoneNumber(from);
    if (senders.status === "success") {
      const { started, failed } = await startWaitingEntries(
        senders.data,
        "text"
      );
      if (started + failed > 0) {
        log().info(
          { event: "text-started", started, failed },
          "started quests for a text"
        );
        return reply(started > 0 ? STARTED_TEXT : NOT_STARTED_TEXT);
      }
    }
    const outcome = await answerByText(from, messageBody);
    log().info(
      { event: "text-answered", outcome: outcome.outcome },
      "answered a text to the puzzle master"
    );
    switch (outcome.outcome) {
      case "unknown":
        return reply(NOT_REGISTERED_TEXT);
      case "right":
        return reply(outcome.confirmation);
      case "wrong":
        return reply(WRONG_ANSWER_TEXT);
      case "answered":
        return reply(ALREADY_ANSWERED_TEXT);
      case "none":
        return reply(NOT_EXPECTED_TEXT);
    }
  } catch (err) {
    log().error(
      { event: "text-failed", err },
      "couldn't answer a text to the puzzle master"
    );
    return reply(NOT_CHECKED_TEXT);
  }
}

/** What became of a texted answer. */
type TextedAnswer =
  | { outcome: "unknown" | "wrong" | "answered" | "none" }
  | { outcome: "right"; confirmation: string };

/**
 * Tries a texted answer on each challenge the sender's entries wait for,
 * until one is right.
 * @param from the sender's number
 * @param answer the answer
 * @returns what became of it: unknown for a number no user has; answered if
 *  every challenge it was tried on had just been answered, by a teammate
 * @throws if the database fails
 */
async function answerByText(
  from: string,
  answer: string
): Promise<TextedAnswer> {
  const getUserResult = await UserService.getUsersByPhoneNumber(from);
  if (getUserResult.status === "error") {
    return { outcome: "unknown" };
  }
  const waiting: { quest: QuestService.Quest; userId: string }[] = [];
  for (const user of getUserResult.data) {
    // Gets the entries of the user and any teams the user is a member of.
    const assigneeIds = await user.getAssigneeIds();
    const getQuestsResult = await QuestService.findQuests({ assigneeIds });
    if (getQuestsResult.status === "error") {
      // None of their entries are in any quest.
      continue;
    }
    // Only the entries in progress and waiting for an answer are checked;
    // other entries of the same quests are left alone.
    waiting.push(
      ...getQuestsResult.data
        .filter(
          (quest) =>
            quest.status === QuestStatus.IN_PROGRESS && quest.textResponse
        )
        .map((quest) => ({ quest, userId: user.id ?? "" }))
    );
  }
  if (!waiting.length) {
    return { outcome: "none" };
  }
  let wrong = false;
  for (const { quest, userId } of waiting) {
    const answered = await ChallengeService.answerChallenge(
      quest.name,
      quest.entryId,
      answer,
      { userId, via: "sms" }
    );
    if (answered.status === "error") {
      // The entry has gone since it was found: there's nothing to answer.
      continue;
    }
    if (answered.data.outcome === "right") {
      notifyEntryFollowers("challengeAnswered", quest);
      return { outcome: "right", confirmation: answered.data.confirmation };
    }
    wrong ||= answered.data.outcome === "wrong";
  }
  return { outcome: wrong ? "wrong" : "answered" };
}

/** Who plays an entry, and how each can be sent the puzzle master's messages. */
export interface EntryRecipients {
  /** Every player of the entry. */
  playerIds: string[];
  /** Those whose phones get the puzzle master's messages as push notifications. */
  appPlayerIds: string[];
  /** The numbers to text, in international format. */
  phoneNumbers: string[];
}

/**
 * Finds how to reach a quest's entry's players: by push notification, those
 * with the app; by text message, those who accept texts and, unless the quest
 * says not to text them, those with the app too.
 * @param assignee the user or team playing the entry
 * @param textAppPlayers false to leave out players who have the app
 * @returns the players and how to reach them
 */
export async function recipientsOf(
  assignee: Pick<QuestService.QuestAssignee, "kind" | "id">,
  textAppPlayers: boolean
): Promise<ServiceResult<EntryRecipients>> {
  let userIds: readonly unknown[] = [assignee.id];
  if (assignee.kind === "team") {
    const team = await TeamModel.findById(assignee.id, { memberIds: 1 }).lean();
    if (!team) {
      return {
        status: "error",
        statusCode: 404,
        reason: "not-found",
        message: "The team this quest is assigned to no longer exists",
      };
    }
    userIds = team.memberIds;
  }
  const users = await UserModel.find(
    { _id: { $in: userIds } },
    { phone: 1, sms: 1 }
  ).lean();
  if (assignee.kind === "user" && !users.length) {
    return {
      status: "error",
      statusCode: 404,
      reason: "not-found",
      message: "The user this quest is assigned to no longer exists",
    };
  }
  const playerIds = users.map((user) => user._id.toString());
  const appPlayerIds = [
    ...new Set(
      (await SessionService.findPushTargets(playerIds, "message")).map(
        (target) => target.userId
      )
    ),
  ];
  const phoneNumbers = users.flatMap((user) =>
    user.phone &&
    user.sms &&
    (textAppPlayers || !appPlayerIds.includes(user._id.toString()))
      ? [user.phone]
      : []
  );
  return {
    status: "success",
    statusCode: 200,
    data: { playerIds, appPlayerIds, phoneNumbers },
  };
}

/**
 * Texts a message to each of the given phone numbers through Twilio. Twilio
 * queues the messages and sends them as fast as the carriers allow. Every
 * number is tried, whatever becomes of the others. A number that has opted
 * out (by texting STOP) is recorded as no longer accepting texts, and isn't a
 * failure.
 * @param numbersToMessage the phone numbers to text
 * @param messageToSend the message
 * @returns a success result, or an error result saying how many texts
 *  weren't sent, the reasons for which are logged
 */
export async function sendOutgoingTextMessage(
  numbersToMessage: string[],
  messageToSend: string
): Promise<ServiceResult<undefined>> {
  const client = new Twilio.Twilio(
    config.PQ_TWILIO_ACCOUNT_SID,
    config.PQ_TWILIO_AUTH_TOKEN
  );
  let failed = 0;
  for (const phoneNumber of numbersToMessage) {
    try {
      await client.messages.create({
        body: signed(messageToSend),
        messagingServiceSid: config.PQ_TWILIO_MESSAGING_SERVICE_ID,
        to: phoneNumber,
      });
    } catch (err) {
      // Twilio's message can name the number, so only its code is logged.
      const code = (err as { code?: unknown }).code;
      if (code === TWILIO_OPTED_OUT) {
        await setTextConsent(phoneNumber, false);
        log().info(
          { event: "text-opted-out" },
          "didn't text a number that has opted out, and recorded that it doesn't accept texts"
        );
        continue;
      }
      failed++;
      log().error(
        {
          event: "text-not-sent",
          code,
          status: (err as { status?: unknown }).status,
        },
        "Twilio didn't send a text message"
      );
    }
  }
  if (failed > 0) {
    return {
      status: "error",
      statusCode: 502,
      reason: "messaging-failed",
      message: `${failed} of ${numbersToMessage.length} text messages couldn't be sent; the message is shown in the app`,
    };
  }
  return { status: "success", statusCode: 200 };
}

/** What the puzzle master sends: a message, or a challenge kept with the quest. */
export type Outgoing =
  | {
      message: string;
      /** The answer to wait for and its confirmation, to set a challenge. */
      reply?: { expectedResponse: string; responseConfirmation: string };
    }
  | { challengeId: string };

/**
 * Works out what's sent: a challenge given in full is kept with the quest,
 * and one given by its ID is found there.
 * @param questName the quest
 * @param outgoing what to send
 * @returns the message's text, and the challenge it sets, if any
 */
async function prepare(
  questName: string,
  outgoing: Outgoing
): Promise<
  ServiceResult<{ text: string; challenge?: ChallengeService.QuestChallenge }>
> {
  if ("challengeId" in outgoing) {
    const found = await ChallengeService.findChallenge(
      questName,
      outgoing.challengeId
    );
    return found.status === "error"
      ? found
      : {
          status: "success",
          statusCode: 200,
          data: { text: found.data.message, challenge: found.data },
        };
  }
  if (!outgoing.reply) {
    return {
      status: "success",
      statusCode: 200,
      data: { text: outgoing.message },
    };
  }
  const kept = await ChallengeService.keepChallenge(questName, {
    message: outgoing.message,
    answer: outgoing.reply.expectedResponse,
    confirmation: outgoing.reply.responseConfirmation,
  });
  return kept.status === "error"
    ? kept
    : {
        status: "success",
        statusCode: 200,
        data: { text: outgoing.message, challenge: kept.data },
      };
}

/**
 * Tells those following a quest that something happened to one entry's
 * messages: only staff and its own players, since it's no one else's
 * business; everyone else is told only that the entry changed.
 * @param message which update
 * @param quest the quest, as seen through the entry
 */
export function notifyEntryFollowers(
  message: "messageSent" | "challengeAnswered",
  quest: Pick<QuestService.Quest, "name" | "entryId" | "assignee">
): void {
  WebSocketService.notifyQuestFollowers(
    { message, questName: quest.name, entryId: quest.entryId },
    [],
    // As in a race, whether or not this quest is one.
    { racing: true, assigneeId: quest.assignee.id }
  );
}

/**
 * Delivers a message to an entry: keeps it with the entry, where the app and
 * the quest console show it, tells those following the quest, and sends it
 * to the players' phones as a push notification.
 * @param quest the quest, as seen through the entry
 * @param text the message
 * @param challenge the challenge it sets, if any
 * @param recipients who plays the entry, and who has the app
 * @returns success, or why it couldn't be kept
 */
async function deliver(
  quest: QuestService.Quest,
  text: string,
  challenge: ChallengeService.QuestChallenge | undefined,
  recipients: EntryRecipients
): Promise<ServiceResult<undefined>> {
  const recorded = await ChallengeService.recordMessage(
    quest.name,
    quest.entryId,
    text,
    challenge
  );
  if (recorded.status === "error") {
    return recorded;
  }
  notifyEntryFollowers("messageSent", quest);
  // Not waited for: Apple's and Google's services never slow the console.
  void PushService.sendPush(recipients.appPlayerIds, {
    category: "message",
    questName: quest.name,
    title: quest.displayName || quest.name,
    body: text,
  });
  return recorded;
}

/**
 * Sends the puzzle master's message, or challenge, to every one of a quest's
 * entries in progress: in the app to players who have it, and by text to
 * those who accept texts (each number once), unless the quest says not to
 * text players who have the app.
 * @param questName the quest
 * @param outgoing what to send
 * @returns a success result, or an error result saying why it wasn't sent
 */
export async function sendQuestTextMessageToAll(
  questName: string,
  outgoing: Outgoing
): Promise<ServiceResult<undefined>> {
  if (await QuestService.isTemplate(questName)) {
    return QuestService.templateNotPlayedError(questName);
  }
  const found = await QuestService.getQuestEntries(questName);
  if (found.status === "error") {
    return found;
  }
  const playing = found.data.filter(
    (entry) => entry.status === QuestStatus.IN_PROGRESS
  );
  if (!playing.length) {
    return {
      status: "error",
      statusCode: 400,
      reason: "wrong-state",
      message: `No one is playing quest ${questName} yet`,
    };
  }
  const reached: { quest: QuestService.Quest; recipients: EntryRecipients }[] =
    [];
  for (const quest of playing) {
    const recipients = await recipientsOf(quest.assignee, quest.textAppPlayers);
    if (recipients.status === "error") {
      return recipients;
    }
    reached.push({ quest, recipients: recipients.data });
  }
  if (!reached.some(({ recipients }) => reachable(recipients))) {
    return noRecipients();
  }
  const prepared = await prepare(questName, outgoing);
  if (prepared.status === "error") {
    return prepared;
  }
  for (const { quest, recipients } of reached) {
    const delivered = await deliver(
      quest,
      prepared.data.text,
      prepared.data.challenge,
      recipients
    );
    if (delivered.status === "error") {
      return delivered;
    }
  }
  const numbers = new Set(
    reached.flatMap(({ recipients }) => recipients.phoneNumbers)
  );
  return sendOutgoingTextMessage([...numbers], prepared.data.text);
}

/**
 * Sends the puzzle master's message, or challenge, to one of a quest's
 * entries, once it is in progress: in the app to players who have it, and by
 * text to those who accept texts, unless the quest says not to text players
 * who have the app.
 * @param questName the quest
 * @param entrant the user or team playing the entry
 * @param outgoing what to send
 * @returns a success result, or an error result saying why it wasn't sent
 */
export async function sendQuestTextMessage(
  questName: string,
  entrant: QuestService.EntrantRef,
  outgoing: Outgoing
): Promise<ServiceResult<undefined>> {
  if (await QuestService.isTemplate(questName)) {
    return QuestService.templateNotPlayedError(questName);
  }
  const found = await QuestService.getQuestEntries(questName);
  if (found.status === "error") {
    return found;
  }
  const quest = found.data.find(
    ({ assignee }) =>
      assignee.kind === entrant.kind && assignee.name === entrant.name
  );
  if (!quest) {
    return {
      status: "error",
      statusCode: 404,
      reason: "not-found",
      message: `${entrant.kind} ${entrant.name} isn't playing quest ${questName}`,
    };
  }
  if (quest.status !== QuestStatus.IN_PROGRESS) {
    return {
      status: "error",
      statusCode: 400,
      reason: "wrong-state",
      message: `Quest ${quest.name} is not in progress`,
    };
  }
  const recipients = await recipientsOf(quest.assignee, quest.textAppPlayers);
  if (recipients.status === "error") {
    return recipients;
  }
  if (!reachable(recipients.data)) {
    return noRecipients();
  }
  const prepared = await prepare(questName, outgoing);
  if (prepared.status === "error") {
    return prepared;
  }
  const delivered = await deliver(
    quest,
    prepared.data.text,
    prepared.data.challenge,
    recipients.data
  );
  if (delivered.status === "error") {
    return delivered;
  }
  return recipients.data.phoneNumbers.length
    ? sendOutgoingTextMessage(recipients.data.phoneNumbers, prepared.data.text)
    : delivered;
}

/**
 * Says whether an entry's players can be sent a message at all.
 * @param recipients who plays the entry, and how to reach them
 * @returns true if someone has the app or accepts texts
 */
function reachable(recipients: EntryRecipients): boolean {
  return (
    recipients.appPlayerIds.length > 0 || recipients.phoneNumbers.length > 0
  );
}

/** The error for a message no one can be sent. */
function noRecipients(): ServiceResult<undefined> {
  return {
    status: "error",
    statusCode: 400,
    reason: "no-recipients",
    message: "No players with the app or accepting text messages found",
  };
}

/**
 * Answers the challenge a player's entry in a quest waits for, from the app
 * or the web. A right answer finishes it for the whole entry, and tells
 * those following the entry.
 * @param questName the quest
 * @param player the player: their ID, and the IDs they play as (their own,
 *  and their teams')
 * @param answer the answer, as given
 * @returns the confirmation to show the venue's staff, or why there's none
 */
export async function answerChallengeInApp(
  questName: string,
  player: { userId: string; assigneeIds: string[] },
  answer: string
): Promise<ServiceResult<{ confirmation: string; answeredAt: Date }>> {
  const found = await QuestService.findQuests({
    questName,
    assigneeIds: player.assigneeIds,
  });
  const quest = found.status === "success" ? found.data[0] : undefined;
  if (!quest) {
    // As for the puzzles: a quest that exists, but isn't theirs, is
    // forbidden.
    return (await QuestModel.exists({ name: questName }))
      ? {
          status: "error",
          statusCode: 403,
          reason: "forbidden",
          message: `You aren't playing quest ${questName}`,
        }
      : {
          status: "error",
          statusCode: 404,
          reason: "not-found",
          message: `No quest named ${questName}`,
        };
  }
  if (quest.status !== QuestStatus.IN_PROGRESS) {
    return {
      status: "error",
      statusCode: 400,
      reason: "wrong-state",
      message: `Quest ${questName} is not in progress`,
    };
  }
  const answered = await ChallengeService.answerChallenge(
    questName,
    quest.entryId,
    answer,
    { userId: player.userId, via: "app" }
  );
  if (answered.status === "error") {
    return answered;
  }
  switch (answered.data.outcome) {
    case "right":
      notifyEntryFollowers("challengeAnswered", quest);
      return {
        status: "success",
        statusCode: 200,
        data: {
          confirmation: answered.data.confirmation,
          answeredAt: answered.data.answeredAt,
        },
      };
    case "wrong":
      return {
        status: "error",
        statusCode: 400,
        reason: "wrong-answer",
        message: "That isn't the answer",
      };
    case "none":
      return {
        status: "error",
        statusCode: 400,
        reason: "wrong-state",
        message:
          "No challenge is waiting for an answer: none was sent, or it has been answered",
      };
  }
}

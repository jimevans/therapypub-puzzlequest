// A player's whole journey: signing up, joining a team, starting a quest with
// a phone call, activating puzzles, hints, wrong and right answers, and
// finishing, with a spectator following along live in another window.
import {
  ADMIN,
  api,
  BASE_URL,
  callQuestNumber,
  expectAccessible,
  LIVE_UPDATES_CONNECTED,
  PASSWORD,
  sessionToken,
  unique,
} from "../support.js";

describe("playing a quest", () => {
  const suffix = unique("").slice(1);
  const player = `player-${suffix}`;
  const teamName = `team-${suffix}`;
  const joinCode = `join-${suffix}`;
  const teamDisplayName = `Team ${suffix}`;
  const questName = `quest-${suffix}`;
  const riddle = `riddle-${suffix}`;
  const finale = `finale-${suffix}`;
  const phoneDigits = String(Date.now() % 100).padStart(2, "0");
  let admin = "";
  // The spectator's page, open in its own browsing context all along.
  let monitor: WebdriverIO.BrowsingContext;

  before(async () => {
    admin = await sessionToken(ADMIN);
    await api("POST", "/teams", admin, {
      teamName,
      displayName: teamDisplayName,
      joinCode,
    });
    await api("POST", "/puzzles", admin, {
      puzzleName: riddle,
      displayName: "The Riddle",
      text: "What has **keys** but opens no locks?",
      solutionKeyword: "piano",
      solutionText: "A piano",
      hints: [
        { text: "It makes music", timePenaltySeconds: 60 },
        {
          text: "It is a piano",
          solutionWarning: true,
          timePenaltySeconds: 300,
        },
      ],
    });
    await api("POST", "/puzzles", admin, {
      puzzleName: finale,
      displayName: "The Finale",
      text: "Say done",
      solutionKeyword: "done",
      solutionText: "Done",
    });
    await api("POST", "/quests", admin, {
      questName,
      displayName: "The Quest",
      // Its players start it by calling the quest number.
      startedBy: "phone",
      entrants: [{ kind: "team", name: teamName }],
      puzzles: [
        { puzzleName: riddle, activationCode: "riddle-code" },
        { puzzleName: finale, activationCode: "finale-code" },
      ],
    });
  });

  it("signs up", async () => {
    await browser.url("/user/register");
    await $("#user-name").setValue(player);
    await $("#display-name").setValue("The Player");
    await $("#password").setValue(PASSWORD);
    await $("#password-confirm").setValue(PASSWORD);
    await $("#email").setValue(`${player}@example.com`);
    await $("#phone").setValue(`(312) 555-01${phoneDigits}`);
    await $("#allow-sms").click();
    await $("#sign-up").click();

    // Signing up signs the player in, and goes home.
    await expect($(`a[href="/user/${player}"]`)).toExist();
    await expect($("h1=Your quests")).toBeDisplayed();
    await expectAccessible();
  });

  it("joins a team with its join code alone", async () => {
    await browser.url(`/user/${player}`);
    await $("#join-team").click();
    await expect($("#team-choice")).not.toExist();
    await $("#join-code").setValue(joinCode.toUpperCase());
    await $("#join-team-confirm").click();

    await expect($(`[data-team-name="${teamName}"]`)).toHaveText(
      expect.stringContaining(teamDisplayName)
    );
    await expect($('#teams [role="status"]')).toHaveText(
      `You joined ${teamDisplayName}.`
    );
  });

  it("starts the quest by calling its number", async () => {
    const heard = await callQuestNumber(`+131255501${phoneDigits}`);
    expect(heard).toContain("Your quest starts now");

    await browser.url("/");
    await $(`a[href="/quest/${questName}"]`).click();
    await expect($("#quest-progress")).toBeDisplayed();
  });

  it("shows spectators no more of the quest than a player has reached", async () => {
    // Over BiDi, this opens a context of its own, and doesn't switch to it.
    monitor = (await browser.newWindow(
      `${BASE_URL}/monitor/quest/${questName}`
    )) as WebdriverIO.BrowsingContext;

    await expect(monitor).toHaveUrl(`${BASE_URL}/monitor/quest/${questName}`);
    await expect(monitor.$(`[data-puzzle-name="${riddle}"]`)).toExist();
    await expect(monitor.$(`[data-puzzle-name="${finale}"]`)).not.toExist();
    await expect(monitor.$(LIVE_UPDATES_CONNECTED)).toExist();
    expect(await monitor.$("body").getHTML()).not.toContain(finale);
    await expect(
      $(`a[href="/quest/${questName}/puzzle/${finale}"]`)
    ).not.toExist();
    await expectAccessible();
  });

  it("needs the puzzle's activation code", async () => {
    await $(`a[href="/quest/${questName}/puzzle/${riddle}"]`).click();
    await $("#activation-code").setValue("wrong");
    await $("#activate").click();

    await expect($('[role="alert"]')).toHaveText(
      "Incorrect activation code for puzzle"
    );
    await expectAccessible();
  });

  it("activates the puzzle with the right code", async () => {
    await $("#activation-code").setValue("riddle-code");
    await $("#activate").click();

    await expect($("#guess")).toBeDisplayed();
    // Screen readers are told what happened (where focus goes is checked in
    // web.e2e.ts, in a single window).
    await expect($("[data-announcement]")).toHaveText("The puzzle is started.");
    await expect($("#puzzle-content strong")).toHaveText("keys");
  });

  it("reveals hints, warning before one that gives the solution away", async () => {
    await $("#reveal-hint").click();
    await expect($("#hints")).toHaveText(
      expect.stringContaining("It makes music")
    );

    await $("#reveal-hint").click();
    await $("button=Show it").click();

    await expect($("#hints")).toHaveText(
      expect.stringContaining("It is a piano")
    );
    await expect($("#reveal-hint")).not.toExist();
    await expectAccessible();
  });

  it("says when an answer is wrong", async () => {
    await $("#guess").setValue("organ");
    await $("#check-answer").click();

    await expect($('[role="alert"]')).toHaveText(
      "Incorrect guess for puzzle solution"
    );
    await expect($("#solution")).not.toExist();
    await expectAccessible();
  });

  it("accepts the right answer, however it's typed", async () => {
    await $("#guess").setValue("Is it a PIANO?");
    await $("#check-answer").click();

    await expect($("#solution-text")).toHaveText("A piano");
  });

  it("updates the spectator's page live", async () => {
    await expect(monitor.$(`[data-puzzle-name="${riddle}"]`)).toHaveText(
      expect.stringContaining("A piano")
    );
    await expect(monitor.$(`[data-puzzle-name="${finale}"]`)).toExist();
  });

  it("leads on to the next puzzle", async () => {
    await $("=On to The Finale").click();

    await expect($("h1=The Finale")).toBeDisplayed();
    await expect($("#activation-code")).toHaveValue("");
  });

  it("stops the players while the puzzle master has the quest paused", async () => {
    await expect($("#paused-banner")).not.toExist();
    await expect($(LIVE_UPDATES_CONNECTED)).toExist();

    await api("POST", `/quests/${questName}/pause`, admin);
    await expect($("#paused-banner")).toBeDisplayed();
    await expect($("#activation-code")).toBeDisabled();

    await api("POST", `/quests/${questName}/resume`, admin);
    await expect($("#paused-banner")).not.toExist();
    await expect($("#activation-code")).toBeEnabled();
    await expectAccessible();
  });

  it("finishes the quest with the last puzzle", async () => {
    await $("#activation-code").setValue("finale-code");
    await $("#activate").click();
    await $("#guess").setValue("done");
    await $("#check-answer").click();

    await expect($("#solution-text")).toHaveText("Done");
    await expect($("#quest-finished")).toBeDisplayed();
    const quest = await api("GET", `/quests/${questName}`, admin);
    expect(quest.entries[0].statusDescription).toBe("Completed");
    expect(quest.entries[0].progress.penaltyMs).toBe(360000);
    await expectAccessible();
  });
});

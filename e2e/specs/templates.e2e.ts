// A template, as an administrator gives it to players, and as a new player
// gets it on signing up: each gets their own copy, which starts at once, and
// finds it on their home page.
import {
  ADMIN,
  api,
  expectAccessible,
  PASSWORD,
  sessionToken,
  signIn,
  unique,
} from "../support.js";

describe("giving a template to players", () => {
  const suffix = unique("").slice(1);
  const template = `tpl-${suffix}`;
  const pat = `tpl-pat-${suffix}`;
  const sam = `tpl-sam-${suffix}`;
  const puzzle = `tpl-puzzle-${suffix}`;

  before(async () => {
    const admin = await sessionToken(ADMIN);
    for (const [userName, displayName] of [
      [pat, "Template Pat"],
      [sam, "Template Sam"],
    ]) {
      await api("POST", "/users", await sessionToken(ADMIN), {
        userName,
        displayName,
        email: `${userName}@example.com`,
        password: PASSWORD,
      });
    }
    await api("POST", "/puzzles", admin, {
      puzzleName: puzzle,
      displayName: "The Welcome",
      text: "Say **yes**",
      solutionKeyword: "yes",
      solutionText: "Yes",
    });
    await api("POST", "/quests", admin, {
      questName: template,
      displayName: "Learn to Play",
      template: true,
      startCopies: true,
      puzzles: [{ puzzleName: puzzle, activatesItself: true }],
    });
    await signIn(ADMIN);
  });

  it("shows the template's stops, with a way to give it to players", async () => {
    await $(`a[href="/quest/${template}"]`).waitForExist();
    await browser.url(`/quest/${template}`);

    await expect($("h1=Learn to Play")).toBeDisplayed();
    await expect($(`#stops [data-puzzle-name="${puzzle}"]`)).toHaveText(
      expect.stringContaining("None: starts when reached")
    );
    await expect($("#give-copies")).toBeDisabled();
    await expectAccessible();
  });

  it("gives chosen players their own copies", async () => {
    for (const userName of [pat, sam]) {
      await $("#player-choice").selectByAttribute("value", userName);
      await $("button=Add").click();
    }
    await $("#give-copies").click();

    await expect($("#give-result")).toHaveText(
      `Copies for Template Pat (${pat}), Template Sam (${sam}).`
    );
    await expectAccessible();
  });

  it("says a player who already has a copy keeps it", async () => {
    await $("#player-choice").selectByAttribute("value", pat);
    await $("button=Add").click();
    await $("#give-copies").click();

    await expect($("#give-result")).toHaveText(
      `Already had one: Template Pat (${pat}).`
    );
  });

  it("counts the copies on the list, and shows them when asked", async () => {
    await browser.url("/quests");

    // The third column counts the copies; the name, in the second, may
    // have digits of its own.
    await expect(
      $(`#templates-table [data-quest-name="${template}"] td:nth-child(3)`)
    ).toHaveText("2");
    await expect($(`[data-quest-name="${template}-${pat}"]`)).not.toExist();
    await $("#show-copies").click();
    await expect(
      $(`#quests-table [data-quest-name="${template}-${pat}"]`)
    ).toHaveText(expect.stringContaining("Copy of Learn to Play"));
    await expectAccessible();
  });

  it("starts each player's copy at once, which they find on their home page", async () => {
    await signIn(pat);
    const link = $(`a[href="/quest/${template}-${pat}"]`);

    await expect(link).toHaveText("Learn to Play");
    await link.click();
    await $(`a[href="/quest/${template}-${pat}/puzzle/${puzzle}"]`).click();
    await expect($("#puzzle-content strong")).toHaveText("yes");
    await expect($("#activation-code")).not.toExist();
  });
});

describe("a template for new players", () => {
  const suffix = unique("").slice(1);
  const template = `tpl-new-${suffix}`;
  const puzzle = `tpl-new-puzzle-${suffix}`;
  // Typed with capitals, and kept in lower case.
  const typed = `New-Player-${suffix}`;
  const player = typed.toLowerCase();
  let admin = "";

  before(async () => {
    admin = await sessionToken(ADMIN);
    await api("POST", "/puzzles", admin, {
      puzzleName: puzzle,
      displayName: "First Steps",
      text: "Say **ready**",
      solutionKeyword: "ready",
      solutionText: "Ready",
    });
    await api("POST", "/quests", admin, {
      questName: template,
      displayName: "Welcome Aboard",
      template: true,
      startCopies: true,
      forNewPlayers: true,
      puzzles: [{ puzzleName: puzzle, activatesItself: true }],
    });
  });

  // Every player signing up from now on would get a copy, so later specs'
  // players would have a quest they don't expect.
  after(async () => {
    await api("PATCH", `/quests/${template}`, admin, { forNewPlayers: false });
  });

  it("gives a player signing up a copy, started, on their home page", async () => {
    await browser.url("/logout");
    await browser.url("/user/register");
    await $("#user-name").setValue(typed);
    await $("#display-name").setValue("New Player");
    await $("#password").setValue(PASSWORD);
    await $("#password-confirm").setValue(PASSWORD);
    await $("#email").setValue(`${player}@example.com`);
    await $("#sign-up").click();

    const link = $(`a[href="/quest/${template}-${player}"]`);
    await expect(link).toHaveText("Welcome Aboard");
    await link.click();
    await $(`a[href="/quest/${template}-${player}/puzzle/${puzzle}"]`).click();
    await expect($("#puzzle-content strong")).toHaveText("ready");
  });
});

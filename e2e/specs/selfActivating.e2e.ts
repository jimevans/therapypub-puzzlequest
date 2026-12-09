// A quest whose stops start without a code: the player goes straight from one
// puzzle to the next, never asked for an activation code.
import {
  ADMIN,
  api,
  expectAccessible,
  PASSWORD,
  sessionToken,
  signIn,
  unique,
} from "../support.js";

describe("a quest whose stops start without a code", () => {
  const suffix = unique("").slice(1);
  const player = `self-${suffix}`;
  const questName = `self-quest-${suffix}`;
  const first = `self-first-${suffix}`;
  const second = `self-second-${suffix}`;

  before(async () => {
    const admin = await sessionToken(ADMIN);
    await api("POST", "/users", await sessionToken(ADMIN), {
      userName: player,
      displayName: "Self Player",
      email: `${player}@example.com`,
      password: PASSWORD,
    });
    for (const [name, displayName] of [
      [first, "The Opener"],
      [second, "The Closer"],
    ]) {
      await api("POST", "/puzzles", admin, {
        puzzleName: name,
        displayName,
        text: "Say **yes**",
        solutionKeyword: "yes",
        solutionText: "Yes",
      });
    }
    await api("POST", "/quests", admin, {
      questName,
      displayName: "The Self Quest",
      entrants: [{ kind: "player", name: player }],
      puzzles: [
        { puzzleName: first, activatesItself: true },
        { puzzleName: second, activatesItself: true },
      ],
    });
    await api("POST", `/quests/${questName}/start`, admin);
    await signIn(player);
  });

  it("shows the first puzzle at once, with no code to enter", async () => {
    // Signed in once the home page lists the quest; then as a player would.
    await $(`a[href="/quest/${questName}"]`).click();
    await $(`a[href="/quest/${questName}/puzzle/${first}"]`).click();

    await expect($("#puzzle-content strong")).toHaveText("yes");
    await expect($("#guess")).toBeDisplayed();
    await expect($("#activation-code")).not.toExist();
    await expectAccessible();
  });

  it("goes straight on to the next puzzle once it's solved", async () => {
    await $("#guess").setValue("yes");
    await $("#check-answer").click();
    await expect($("#solution-text")).toHaveText("Yes");

    await $("=On to The Closer").click();

    await expect($("h1=The Closer")).toBeDisplayed();
    await expect($("#guess")).toBeDisplayed();
    await expect($("#activation-code")).not.toExist();
    await expectAccessible();
  });
});

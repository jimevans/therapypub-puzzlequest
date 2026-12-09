// An administrator authoring puzzles and a quest through the pages, and
// finding them in the admin page's lists.
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ADMIN,
  api,
  blockedByPolicy,
  expectAccessible,
  LIVE_UPDATES_CONNECTED,
  PASSWORD,
  recordPolicyViolations,
  sessionToken,
  signIn,
  unique,
} from "../support.js";

describe("authoring", () => {
  const suffix = unique("").slice(1);
  const textPuzzle = `text-${suffix}`;
  const imagePuzzle = `image-${suffix}`;
  // The image puzzle's file, as uploaded.
  let imagePath = "";
  const questName = `quest-${suffix}`;
  const copyName = `copy-${suffix}`;
  const teamName = unique("listed-team");
  const player = `author-player-${suffix}`;
  const imageFile = path.join(tmpdir(), `${imagePuzzle}.png`);
  const uploadedFile = path.join(
    import.meta.dirname,
    `../../storage/puzzleData/${imagePuzzle}.png`
  );
  let admin = "";

  before(async () => {
    admin = await sessionToken(ADMIN);
    await recordPolicyViolations();
    writeFileSync(
      imageFile,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==",
        "base64"
      )
    );
    await api("POST", "/users", await sessionToken(ADMIN), {
      userName: player,
      displayName: "Author's Player",
      email: `${player}@example.com`,
      password: PASSWORD,
    });
    await signIn(ADMIN);
    await expect($("#puzzles")).toExist();
  });

  after(async () => {
    // Gone already if the test that makes it failed.
    await api("DELETE", `/quests/${copyName}`, admin).catch(() => {});
    rmSync(imageFile, { force: true });
    rmSync(uploadedFile, { force: true });
  });

  it("creates a text puzzle with a hint, previewing its Markdown", async () => {
    await browser.url("/puzzle/new");
    await $("#puzzle-name").setValue(textPuzzle);
    await $("#display-name").setValue("A Text Puzzle");
    await $("#puzzle-text").setValue("Name a **color**");
    await expect($("#puzzle-content strong")).toHaveText("color");
    await $("#solution-keyword").setValue("red");
    await $("#solution-display-text").setValue("Red");
    await $("#add-hint").click();
    await $("#hint-1-text").setValue("Think of roses");
    await $("#hint-1-penalty").setValue("45");
    await $("#save-puzzle").click();
    await expect($("#edit-puzzle")).toExist();
    await expect(browser).toHaveUrl(
      expect.stringContaining(`/puzzle/${textPuzzle}`)
    );

    const puzzle = await api("GET", `/puzzles/${textPuzzle}`, admin);
    expect(puzzle).toMatchObject({
      displayName: "A Text Puzzle",
      text: "Name a **color**",
      solutionKeyword: "red",
      hints: [{ text: "Think of roses", timePenaltySeconds: 45 }],
    });
    await expectAccessible();
  });

  it("creates an image puzzle, uploading its file", async () => {
    await browser.url("/puzzle/new");
    await $("#puzzle-name").setValue(imagePuzzle);
    await $("#display-name").setValue("An Image Puzzle");
    await $("#puzzle-type").selectByAttribute("value", "image");
    await $("#puzzle-file").setValue(imageFile);
    await expect($("#puzzle-content img")).toHaveAttribute(
      "src",
      expect.stringContaining("blob:")
    );
    await $("#solution-keyword").setValue("blue");
    await $("#solution-display-text").setValue("Blue");
    await $("#save-puzzle").click();
    await expect($("#edit-puzzle")).toExist();
    // Named after the puzzle, with a random part no one can guess.
    const uploaded = new RegExp(
      `^/puzzleData/${imagePuzzle}-[0-9a-f]{12}\\.png$`
    );
    await expect($("#puzzle-content img")).toHaveAttribute(
      "src",
      expect.stringMatching(uploaded)
    );

    const puzzle = await api("GET", `/puzzles/${imagePuzzle}`, admin);
    expect(puzzle.text).toMatch(uploaded);
    imagePath = puzzle.text;
  });

  it("keeps an image puzzle's file when it's edited without a new one", async () => {
    await browser.url(`/puzzle/${imagePuzzle}/edit`);
    await $("#display-name").setValue("A Renamed Puzzle");
    await $("#save-puzzle").click();
    await expect($("h1=A Renamed Puzzle")).toExist();

    const puzzle = await api("GET", `/puzzles/${imagePuzzle}`, admin);
    expect(puzzle.text).toBe(imagePath);
  });

  it("asks in the page before leaving unsaved changes", async () => {
    await browser.url(`/puzzle/${textPuzzle}/edit`);
    await $("#display-name").setValue("Never Saved");
    await $("#puzzles").click();
    await expect($("#leave-dialog")).toBeDisplayed();
    await $("#leave-dialog").$("button=Keep editing").click();
    await expect($("#display-name")).toHaveValue("Never Saved");

    await $("#puzzles").click();
    await $("#leave-dialog").$("button=Leave").click();
    await expect($("#new-puzzle")).toExist();
    const puzzle = await api("GET", `/puzzles/${textPuzzle}`, admin);
    expect(puzzle.displayName).toBe("A Text Puzzle");
  });

  it("lists the puzzles on the admin page", async () => {
    await browser.url("/");
    await expect(browser).toHaveUrl(expect.stringContaining("/quests"));
    await $("#puzzles").click();

    await expect($(`a[href="/puzzle/${textPuzzle}"]`)).toExist();
    await expect($(`a[href="/puzzle/${imagePuzzle}"]`)).toExist();
  });

  it("creates a quest, picking its player and puzzles", async () => {
    await browser.url("/quest/new");
    await $("#quest-name").setValue(questName);
    await $("#display-name").setValue("An Authored Quest");
    await $("#entrant-choice").selectByAttribute("value", `player:${player}`);
    await $("#add-entrant").click();
    await expect($(`#entrants [data-entrant="player:${player}"]`)).toExist();

    await $("#add-puzzles").click();
    for (const puzzle of [textPuzzle, imagePuzzle]) {
      await $("#puzzle-search").setValue(puzzle);
      await $("#choose-0").click();
    }
    await $("#puzzle-picker").$("button=Add 2 puzzles").click();
    await expect($(`#stops [data-puzzle-name="${textPuzzle}"]`)).toExist();
    await expect($(`#stops [data-puzzle-name="${imagePuzzle}"]`)).toExist();
    await expectAccessible();
  });

  it("reorders the stops by keyboard, and with the mouse", async () => {
    const order = async () =>
      $$("#stops [data-puzzle-name]").map((stop) =>
        stop.getAttribute("data-puzzle-name")
      );
    expect(await order()).toEqual([textPuzzle, imagePuzzle]);

    // Each key waits for what a screen reader would be told, since the list
    // measures itself after the pick-up and ignores keys until it has.
    const moving = await $('button[aria-label="Move A Renamed Puzzle"]');
    await moving.click();
    await browser.keys(" ");
    await expect(moving).toHaveAttribute("aria-pressed", "true");
    // The entrants and the stops are each a list with its own live region.
    const announced = async () =>
      (
        await $$('[id^="DndLiveRegion"]').map((region) => region.getText())
      ).join(" ");
    await browser.waitUntil(async () => {
      await browser.keys("ArrowUp");
      return (await announced()).includes("over position 1 of 2");
    });
    await browser.keys(" ");
    await browser.waitUntil(
      async () =>
        JSON.stringify(await order()) ===
        JSON.stringify([imagePuzzle, textPuzzle])
    );

    // Moved the way a hand would: the list follows the pointer once it has
    // moved a few pixels, and needs moves to follow. A slow browser can miss
    // moves made in a fixed time, so the button stays held (one pointer, its
    // release skipped) while the pointer moves until the list says the row is
    // over the top position; only then is it let go.
    const handle = await $('button[aria-label="Move A Text Puzzle"]');
    const target = await $('button[aria-label="Move A Renamed Puzzle"]');
    const pointer = () => browser.action("pointer", { id: "dragging" });
    // The page can still be settling after the keyboard move (Firefox was
    // seen to shift the handle 45 pixels between finding it and pressing),
    // so a press can land beside the handle. The dragged row has a class of
    // its own, so a press that started no drag is let go and made again.
    const dragging = () =>
      browser.execute(() =>
        Array.from(document.querySelectorAll("#stops li")).some(
          (row) => row.className !== ""
        )
      );
    await browser.waitUntil(async () => {
      await pointer()
        .move({ origin: handle })
        .down()
        .move({ origin: handle, y: -10, duration: 100 })
        .perform(true);
      if (await dragging()) {
        return true;
      }
      await pointer().up().perform(true);
      return false;
    });
    await browser.waitUntil(async () => {
      await pointer().move({ origin: target, duration: 100 }).perform(true);
      return (await announced()).includes(
        "A Text Puzzle is over position 1 of 2"
      );
    });
    await pointer().up().perform();
    await browser.waitUntil(
      async () =>
        JSON.stringify(await order()) ===
        JSON.stringify([textPuzzle, imagePuzzle])
    );
    // Dragging moves the rows by setting their styles, which the policy
    // allows only through the DOM, not as markup.
    expect(await blockedByPolicy()).toEqual([]);
  });

  it("saves the quest, and opens its console", async () => {
    await $("#save-quest").click();
    await expect($("#stops")).toBeDisplayed();

    const quest = await api("GET", `/quests/${questName}`, admin);
    expect(quest.entries).toHaveLength(1);
    expect(quest.entries[0].entrant).toMatchObject({
      kind: "player",
      name: player,
    });
    expect(
      quest.entries[0].puzzles.map((p: { puzzleName: string }) => p.puzzleName)
    ).toEqual([textPuzzle, imagePuzzle]);
  });

  it("lists the quest on the admin page, with who plays it", async () => {
    await browser.url("/quests");

    await expect($(`a[href="/quest/${questName}"]`)).toExist();
    await expect($(`[data-quest-name="${questName}"]`)).toHaveText(
      expect.stringContaining("Author's Player")
    );
    // Copy is a link styled as a button; it sits beside Delete, not above.
    const copy = await $('[aria-label="Copy An Authored Quest"]').getLocation();
    const remove = await $(
      '[aria-label="Delete An Authored Quest"]'
    ).getLocation();
    expect(Math.abs(copy.y - remove.y)).toBeLessThan(4);
    expect(copy.x).toBeLessThan(remove.x);
    // And each one's text is in its middle, not at its top.
    for (const label of ["Copy", "Delete"]) {
      const offset = await browser.execute((selector) => {
        const button = document.querySelector(selector)!;
        const text = document.createRange();
        text.selectNodeContents(button);
        const box = button.getBoundingClientRect();
        const words = text.getBoundingClientRect();
        return Math.abs(
          words.top + words.height / 2 - (box.top + box.height / 2)
        );
      }, `[aria-label="${label} An Authored Quest"]`);
      expect(offset).toBeLessThan(3);
    }
    await expectAccessible();
  });

  it("opens the quest's console from the list, showing every stop", async () => {
    await $(`a[href="/quest/${questName}"]`).click();
    await expect($("#stops")).toBeDisplayed();
    await expect($(`#stops [data-puzzle-name="${textPuzzle}"]`)).toHaveText(
      expect.stringContaining("Unavailable")
    );
    await expect($(`#stops [data-puzzle-name="${imagePuzzle}"]`)).toExist();
    await expect($(LIVE_UPDATES_CONNECTED)).toExist();
    await expectAccessible();
  });

  it("starts the quest after asking, and logs it", async () => {
    await $("#start-quest").click();
    await $("#action-dialog").$("button=Start").click();

    await expect($("#quest-status")).toHaveText("In progress");
    await expect($(`#stops [data-puzzle-name="${textPuzzle}"]`)).toHaveText(
      expect.stringContaining("Awaiting activation")
    );
    await expect($("#activity")).toHaveText(
      expect.stringContaining(`Quest started by ${ADMIN}`)
    );
    await expectAccessible();
  });

  it("keeps the stop the players have reached in place in the editor", async () => {
    await $("#edit-quest").click();
    await expect($(`#stops [data-puzzle-name="${textPuzzle}"]`)).toHaveText(
      // Shown in capitals, which is how the browser reads it out.
      expect.stringMatching(/reached/i)
    );
    await expect($('button[aria-label="Move A Text Puzzle"]')).not.toExist();

    await $("a=Cancel").click();
    await expect($("#quest-status")).toHaveText("In progress");
  });

  it("pauses and resumes the quest", async () => {
    await $("#pause-quest").click();
    await $("#action-dialog").$("button=Pause").click();
    await expect($("#paused-banner")).toBeDisplayed();

    await $("#resume-quest").click();
    await expect($("#paused-banner")).not.toExist();
    await expect($("#activity")).toHaveText(
      expect.stringContaining("Quest resumed")
    );
  });

  it("skips a puzzle the players are stuck on, then resets it", async () => {
    await $(`button[aria-label="Skip A Text Puzzle"]`).click();
    await $("#action-dialog").$("button=Skip").click();
    await expect($(`#stops [data-puzzle-name="${textPuzzle}"]`)).toHaveText(
      expect.stringContaining("Skipped")
    );

    await $(`button[aria-label="Reset A Text Puzzle"]`).click();
    await $("#reset-puzzle-dialog").$("button=Reset").click();
    await expect($(`#stops [data-puzzle-name="${textPuzzle}"]`)).toHaveText(
      expect.stringContaining("In progress")
    );
    await expectAccessible();
  });

  it("says when no player can be texted", async () => {
    await $("#text-players").click();
    await $("#text-message").setValue("Look up");
    await $("#text-dialog").$("button=Send").click();

    await expect($("#text-dialog").$('[role="alert"]')).toBeDisplayed();
    await $("#text-dialog").$("button=Cancel").click();
  });

  it("downloads the run book, the QR cards and a QR code", async () => {
    await $(`button[aria-label="QR code for A Text Puzzle"]`).click();
    const dialog = $("#qr-code-dialog");
    const links = [
      (await $("#run-book").getAttribute("href")) ?? "",
      (await $("#qr-cards").getAttribute("href")) ?? "",
      (await dialog.$("a=Download PNG").getAttribute("href")) ?? "",
    ];
    await dialog.$("button=Done").click();
    const types = await browser.execute(
      async (hrefs: string[]) =>
        Promise.all(
          hrefs.map(
            async (href) =>
              (await fetch(href)).headers.get("content-type") ?? ""
          )
        ),
      links
    );

    expect(types).toEqual(["application/pdf", "application/pdf", "image/png"]);
  });

  it("resets the quest after asking", async () => {
    await $("#reset-quest").click();
    await $("#action-dialog").$("button=Reset").click();

    await expect($("#quest-status")).toHaveText("Not yet started");
    await expect($("#activity")).toHaveText(
      expect.stringContaining("Quest reset")
    );
  });

  it("copies the quest for another player, keeping its codes", async () => {
    await $("#copy-quest").click();
    await $("#quest-name").setValue(copyName);
    await $("#entrant-choice").selectByAttribute("value", `player:${player}`);
    await $("#add-entrant").click();
    await expectAccessible();
    await $("#save-copy").click();

    await expect($("#quest-status")).toHaveText("Not yet started");
    await expect(browser).toHaveUrl(
      expect.stringContaining(`/quest/${copyName}`)
    );
    const codes = async (name: string) =>
      (await api("GET", `/quests/${name}`, admin)).stops.map(
        (stop: { activationCode: string }) => stop.activationCode
      );
    const original = await codes(questName);
    expect(original).toEqual([expect.any(String), expect.any(String)]);
    expect(await codes(copyName)).toEqual(original);
  });

  it("sets up a team in the page", async () => {
    await $("#teams").click();
    await $("#new-team").click();
    await $("#team-name").setValue(teamName);
    await $("#team-display-name").setValue("A Listed Team");
    await $("#team-join-code").setValue(`${teamName}-code`);
    await $("#save-team").click();
    await expect($(`[data-team-name="${teamName}"]`)).toHaveText(
      expect.stringContaining("A Listed Team")
    );

    await $('button[aria-label="Edit A Listed Team"]').click();
    await $("#team-display-name").setValue("A Renamed Team");
    await $("#save-team").click();
    await expect($(`[data-team-name="${teamName}"]`)).toHaveText(
      expect.stringContaining("A Renamed Team")
    );
    await expectAccessible();
  });

  it("adds a player to the team, and removes them", async () => {
    await $('button[aria-label="Edit A Renamed Team"]').click();
    await $("#team-add-member").selectByAttribute("value", player);
    await $("#team-add-member-button").click();
    await $("#save-team").click();
    await expect($(`[data-team-name="${teamName}"]`)).toHaveText(
      expect.stringContaining("Author's Player")
    );
    const team = await api("GET", `/teams/${teamName}`, admin);
    expect(
      team.members.map((member: { userName: string }) => member.userName)
    ).toEqual([player]);

    await $('button[aria-label="Edit A Renamed Team"]').click();
    await $(`#team-members [data-user-name="${player}"]`)
      .$("button=Remove")
      .click();
    await $("#save-team").click();
    await expect($(`[data-team-name="${teamName}"]`)).not.toHaveText(
      expect.stringContaining("Author's Player")
    );
    await expectAccessible();
  });

  it("confirms deleting in the page, and can keep it", async () => {
    await $('button[aria-label="Delete A Renamed Team"]').click();
    await expect($("#delete-dialog")).toBeDisplayed();

    await $("#delete-dialog").$("button=Keep it").click();
    await expect($("#delete-dialog")).not.toBeDisplayed();
    await expect($(`[data-team-name="${teamName}"]`)).toExist();

    await $('button[aria-label="Delete A Renamed Team"]').click();
    await $("#delete-dialog").$("button=Delete").click();
    await expect($(`[data-team-name="${teamName}"]`)).not.toExist();
  });

  it("explains why a puzzle a quest uses can't be deleted", async () => {
    await $("#puzzles").click();
    await $(`[data-puzzle-name="${textPuzzle}"]`).$("button=Delete").click();
    await $("#delete-dialog").$("button=Delete").click();

    await expect($('[role="alert"]')).toBeDisplayed();
    await expect($(`[data-puzzle-name="${textPuzzle}"]`)).toExist();
  });

  it("deletes a quest", async () => {
    await $("#quests").click();
    await $(`[data-quest-name="${questName}"]`).$("button=Delete").click();
    await $("#delete-dialog").$("button=Delete").click();

    await expect($(`[data-quest-name="${questName}"]`)).not.toExist();
  });
});

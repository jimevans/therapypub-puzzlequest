// The download budgets, checked by `npm run size` after building. Each budget
// names a screen's source file, and the files it loads come from the build's own
// manifest, including any shared chunk, so nothing here can fall out of date as
// the bundler rearranges code.
import { existsSync, readFileSync } from "node:fs";

const MANIFEST = "dist/.vite/manifest.json";
if (!existsSync(MANIFEST)) {
  throw new Error(`${MANIFEST} is missing: run the build first`);
}
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));

/**
 * Finds the scripts that load as soon as a source file is needed: its own, and
 * what those import, but not what they load later on with import().
 * @param {string} source the file's key in the manifest
 * @param {Set<string>} files the files found so far
 * @returns {Set<string>} the built files
 */
function scriptsOf(source, files = new Set()) {
  const entry = manifest[source];
  if (!entry) {
    throw new Error(`${source} isn't in ${MANIFEST}`);
  }
  if (!files.has(entry.file)) {
    files.add(entry.file);
    for (const imported of entry.imports ?? []) {
      scriptsOf(imported, files);
    }
  }
  return files;
}

const firstLoad = scriptsOf("index.html");

const budget = (name, files, limit) => ({
  name,
  path: [...files].map((file) => `dist/${file}`),
  limit,
  gzip: true,
});

const onTopOfFirstLoad = (name, source, limit) =>
  budget(
    name,
    [...scriptsOf(source)].filter((file) => !firstLoad.has(file)),
    limit
  );

export default [
  // 119 KB from 118 (2026-11-08): moving focus to each new screen's heading,
  // and keeping it from being lost, which every page needs.
  // 120 KB from 119 (2026-12-01): react-router 8.5.2 and @tanstack/react-query
  // 5.108 grew it by about 220 bytes, past 119 KB.
  budget("What every page downloads first", firstLoad, "120 KB"),
  onTopOfFirstLoad("The home screen", "src/screens/home/Home.tsx", "19 KB"),
  onTopOfFirstLoad(
    "The quest screen",
    "src/screens/quest/QuestPage.tsx",
    "6 KB"
  ),
  onTopOfFirstLoad(
    "The puzzle screen",
    "src/screens/puzzle/PuzzleScreen.tsx",
    "25 KB"
  ),
  onTopOfFirstLoad(
    "Following a quest",
    "src/screens/followAlong/FollowQuest.tsx",
    "8 KB"
  ),
  onTopOfFirstLoad(
    "Following a puzzle",
    "src/screens/followAlong/FollowPuzzle.tsx",
    "4 KB"
  ),
  onTopOfFirstLoad("The board", "src/screens/followAlong/Board.tsx", "5 KB"),
  onTopOfFirstLoad(
    "Forgot password",
    "src/screens/account/ForgotPassword.tsx",
    "33 KB"
  ),
  onTopOfFirstLoad(
    "Reset password",
    "src/screens/account/ResetPassword.tsx",
    "34 KB"
  ),
  onTopOfFirstLoad(
    "Verify email",
    "src/screens/account/VerifyEmail.tsx",
    "18 KB"
  ),
  onTopOfFirstLoad("Signing up", "src/screens/account/SignUp.tsx", "35 KB"),
  onTopOfFirstLoad("A profile", "src/screens/account/Profile.tsx", "37 KB"),
  onTopOfFirstLoad(
    "Editing a profile",
    "src/screens/account/EditProfile.tsx",
    "35 KB"
  ),
  onTopOfFirstLoad("A list", "src/screens/admin/TeamsList.tsx", "37 KB"),
  onTopOfFirstLoad(
    "A puzzle's details",
    "src/screens/admin/puzzle/PuzzleDetails.tsx",
    "4 KB"
  ),
  onTopOfFirstLoad("Staff's home", "src/screens/staff/StaffHome.tsx", "3 KB"),
  onTopOfFirstLoad(
    "A quest, as staff see it",
    "src/screens/staff/StaffQuest.tsx",
    "6 KB"
  ),
  // 45 KB from 44 (2026-12-08): stops that start without a code show no code
  // or QR code, and a quest of only those offers no QR cards.
  onTopOfFirstLoad(
    "The quest console",
    "src/screens/questConsole/QuestConsole.tsx",
    "45 KB"
  ),
  // Loaded by the console only for a template (2026-12-08). Counted, as every
  // budget is, with the shared code it needs, most of which the console has
  // already downloaded.
  onTopOfFirstLoad(
    "A template's page",
    "src/screens/questConsole/TemplateConsole.tsx",
    "48 KB"
  ),
  // 54 KB from 53 (2026-12-05): its entrant picker became a file of its own,
  // shared with copying a quest, which costs about 210 bytes as a second file.
  onTopOfFirstLoad(
    "The quest editor",
    "src/screens/admin/quest/QuestEditor.tsx",
    "55 KB"
  ),
  onTopOfFirstLoad(
    "The puzzle editor",
    "src/screens/admin/puzzle/PuzzleEditor.tsx",
    "53 KB"
  ),
  onTopOfFirstLoad(
    "A text puzzle's Markdown",
    "src/quests/PuzzleText.tsx",
    "50 KB"
  ),
  onTopOfFirstLoad(
    "The QR code reader",
    "src/screens/puzzle/decodeQr.ts",
    "47 KB"
  ),
  onTopOfFirstLoad(
    "The sign-in screen",
    "src/screens/signIn/SignIn.tsx",
    "33 KB"
  ),
  // Already compressed, and only the Latin files download, by unicode-range.
  {
    name: "Fonts",
    path: "dist/assets/barlow*-latin-[0-9]*-normal-*.woff2",
    limit: "70 KB",
    gzip: false,
  },
];

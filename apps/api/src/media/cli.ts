// The media commands, run from the deployed server code with Node:
//
//   node dist/media/cli.js import FOLDER
//   node dist/media/cli.js list
//
// import copies every file in a folder, such as a download of the old
// server's storage/puzzleData, into the server's media store, replacing
// files of the same name; list lists what the store holds. The store is the
// one the server's settings choose (see src/media/index.ts).
import { runIfStarted } from "../command.js";
import { FolderMediaStore, type MediaStore, mediaStore } from "./index.js";

const USAGE = `Usage:
  import FOLDER
  list`;

/**
 * Writes a line for whoever runs the command.
 * @param line the line
 */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * Copies every file of one store into another.
 * @param from the store to copy from
 * @param to the store to copy into
 * @returns how many files, and bytes, were copied
 */
export async function copyMedia(
  from: MediaStore,
  to: MediaStore
): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  for (const file of await from.list()) {
    await to.put(file.name, await from.read(file.name));
    files++;
    bytes += file.bytes;
  }
  return { files, bytes };
}

/**
 * Runs a command.
 * @param args the command line, after the script
 * @param store the store to work on; the server's by default
 * @returns the exit code
 */
export async function run(
  args: string[],
  store: MediaStore = mediaStore
): Promise<number> {
  const [command, folder, ...rest] = args;
  if (command === "import" && folder !== undefined && rest.length === 0) {
    const source = new FolderMediaStore(folder);
    if ((await source.list()).length === 0) {
      process.stderr.write(`There are no files in ${source.location}\n`);
      return 1;
    }
    const { files, bytes } = await copyMedia(source, store);
    say(
      `Copied ${files} files (${bytes} bytes) from ${source.location} into ${store.location}`
    );
    return 0;
  }
  if (command === "list" && folder === undefined) {
    const files = await store.list();
    for (const file of files) {
      say(`${file.name}\t${file.bytes}`);
    }
    say(`${files.length} files in ${store.location}`);
    return 0;
  }
  process.stderr.write(`${USAGE}\n`);
  return 2;
}

await runIfStarted(import.meta.filename, run);

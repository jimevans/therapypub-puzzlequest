import { PuzzleModel, PuzzleType } from "../models/puzzle.model.js";
import { QuestModel } from "../models/quest.model.js";
import type { ServiceResult } from "../types.js";
import { type Page, type PageQuery, findPage } from "../api/paging.js";
import { isDuplicateKeyError, unexpectedErrorResult } from "../errors.js";
import { log } from "../logger.js";
import { mediaNameOf, mediaStore } from "../media/index.js";

/**
 * The result of a puzzle service operation; data is a Puzzle unless the
 * function's documentation says otherwise.
 */
export type PuzzleResult<T = Puzzle> = ServiceResult<T>;

/** The properties a PuzzleHint is created from. */
export type HintDefinition = Pick<
  PuzzleHint,
  "text" | "solutionWarning" | "timePenalty"
>;

/**
 * The properties a Puzzle is created from: a stored puzzle, or a puzzle sent
 * by the puzzle editor.
 */
export type PuzzleDefinition = Pick<
  Puzzle,
  | "name"
  | "displayName"
  | "type"
  | "text"
  | "solutionKeyword"
  | "solutionDisplayText"
> & { hints?: HintDefinition[] };

/**
 * A data class describing a puzzle hint.
 */
export class PuzzleHint {
  /**
   * Gets or sets the text of the puzzle hint.
   */
  text: string;

  /**
   * Gets or sets a value indicating whether the hint would reveal the puzzle solution
   */
  solutionWarning: boolean;

  /**
   * Gets or sets the time penalty in seconds that revealing the hint costs the player.
   */
  timePenalty: number;

  /**
   * Initializes a new instance of the PuzzleHint class.
   * @param hintDefinition an object containing the definition of hint properties
   */
  constructor(hintDefinition: HintDefinition) {
    this.text = hintDefinition.text;
    this.solutionWarning = hintDefinition.solutionWarning;
    this.timePenalty = hintDefinition.timePenalty;
  }

  /**
   * Gets an object that will be serialized to JSON as the serialized representation
   * of this PuzzleHint.
   * @returns the object to be serialized to JSON
   */
  toJSON(): object {
    return {
      text: this.text,
      solutionWarning: this.solutionWarning,
      timePenalty: this.timePenalty,
    };
  }
}

export class Puzzle {
  /**
   * Gets or sets the unique name of the puzzle.
   */
  name: string;

  /**
   * Gets or sets the display name of the puzzle.
   */
  displayName: string;

  /**
   * Gets or sets the type of puzzle.
   */
  type: number;

  /**
   * Gets or sets the text of the puzzle.
   */
  text: string;

  /**
   * Gets or sets a comma-delimited list of keywords a solution guess must
   * contain to be a correct solution to the puzzle.
   */
  solutionKeyword: string;

  /**
   * Gets or sets the display text for the solution of the puzzle.
   */
  solutionDisplayText: string;

  /**
   * Gets or sets the list of hints for this puzzle.
   */
  hints: PuzzleHint[] = [];

  /**
   * Initializes a new instance of the Puzzle class.
   * @param puzzleDefinition an object containing the definition of puzzle properties
   */
  constructor(puzzleDefinition: PuzzleDefinition) {
    this.name = puzzleDefinition.name;
    this.displayName = puzzleDefinition.displayName;
    this.type = puzzleDefinition.type;
    this.text = puzzleDefinition.text;
    this.solutionKeyword = puzzleDefinition.solutionKeyword;
    this.solutionDisplayText = puzzleDefinition.solutionDisplayText;
    if (puzzleDefinition.hints) {
      this.hints = puzzleDefinition.hints.map((hint) => new PuzzleHint(hint));
    }
  }

  /**
   * Gets an object that will be serialized to JSON as the serialized representation
   * of this Puzzle.
   * @returns the object to be serialized to JSON
   */
  toJSON(): object {
    return {
      name: this.name,
      displayName: this.displayName,
      type: this.type,
      text: this.text,
      solutionKeyword: this.solutionKeyword,
      solutionDisplayText: this.solutionDisplayText,
      hints: this.hints,
    };
  }
}

/**
 * Gets a puzzle by its puzzle name.
 * @param name the name of the puzzle to get
 * @returns a response object containing a status, status code, and data
 */
export async function getPuzzleByPuzzleName(
  name: string
): Promise<PuzzleResult> {
  const foundPuzzle = await PuzzleModel.findOne({ name: name });
  if (foundPuzzle === null) {
    return {
      status: "error",
      statusCode: 404,
      reason: "not-found",
      message: `No puzzle with puzzle name ${name} found`,
    };
  }
  const puzzle = new Puzzle(foundPuzzle);
  if (foundPuzzle.hints) {
    puzzle.hints = foundPuzzle.hints.map((hint) => new PuzzleHint(hint));
  }
  return { status: "success", statusCode: 200, data: puzzle };
}

/**
 * Deletes a puzzle by its puzzle name.
 * @param name the name of the puzzle to delete
 * @returns a response object containing a status, status code, and data
 */
export async function deletePuzzle(
  name: string
): Promise<PuzzleResult<undefined>> {
  const puzzle = await PuzzleModel.findOne(
    { name: name },
    { _id: 1, text: 1 }
  ).lean();
  if (puzzle === null) {
    return {
      status: "error",
      statusCode: 404,
      reason: "not-found",
      message: `Puzzle with puzzle name ${name} does not exist`,
    };
  }
  // Quests refer to their puzzles by ID, so deleting one a quest uses would
  // leave the quest with a puzzle it can't show.
  const quests = await QuestModel.find(
    { "puzzles.puzzleId": puzzle._id },
    { name: 1 }
  ).lean();
  if (quests.length) {
    return {
      status: "error",
      statusCode: 409,
      reason: "in-use",
      message: `Puzzle ${name} is used by ${quests.length === 1 ? "quest" : "quests"} ${quests.map((quest) => quest.name).join(", ")}; remove it from ${quests.length === 1 ? "that quest" : "those quests"} first`,
    };
  }
  await PuzzleModel.deleteOne({ _id: puzzle._id });
  await removeUnusedMedia(puzzle.text);
  return { status: "success", statusCode: 200 };
}

/**
 * Removes a media file a puzzle no longer shows, after its puzzle changed to
 * another or was deleted, unless another puzzle still shows it. Each upload
 * gets a new name, so a replaced file would otherwise stay forever. A file
 * that can't be removed is logged, not reported: the puzzle has changed.
 * @param text the puzzle's old text, which is a media file's path for a
 *  media puzzle
 */
async function removeUnusedMedia(text: string | undefined): Promise<void> {
  const name = text === undefined ? undefined : mediaNameOf(text);
  if (name === undefined || (await PuzzleModel.exists({ text }))) {
    return;
  }
  try {
    await mediaStore.remove(name);
  } catch (err) {
    log().error(
      { event: "media-not-removed", err },
      "couldn't remove a media file no puzzle shows"
    );
  }
}

/**
 * Creates a new puzzle.
 * @param puzzle the definition of the puzzle to create
 * @returns a response object containing a status, status code, and data
 */
export async function createPuzzle(
  puzzle: PuzzleDefinition
): Promise<PuzzleResult<undefined>> {
  const existingPuzzles = await PuzzleModel.find({ name: puzzle.name }).lean();
  const puzzleExists = existingPuzzles.length !== 0;
  if (puzzleExists) {
    return {
      status: "error",
      statusCode: 400,
      reason: "already-exists",
      message: `Puzzle with puzzle name ${puzzle.name} already exists`,
    };
  }

  try {
    const newPuzzle = new PuzzleModel({
      name: puzzle.name,
      displayName: puzzle.displayName || puzzle.name,
      type: puzzle.type || PuzzleType.TEXT,
      text: puzzle.text || "",
      solutionKeyword: puzzle.solutionKeyword || "",
      solutionDisplayText: puzzle.solutionDisplayText || "",
      hints: puzzle.hints || [],
    });
    await newPuzzle.save();
  } catch (err) {
    if (isDuplicateKeyError(err, "name")) {
      return {
        status: "error",
        statusCode: 400,
        reason: "already-exists",
        message: `Puzzle with puzzle name ${puzzle.name} already exists`,
      };
    }
    return unexpectedErrorResult("createPuzzle", err);
  }
  return { status: "success", statusCode: 200 };
}

/**
 * Updates a puzzle.
 * @param name the name of the puzzle to update
 * @param puzzleData the data to update the puzzle definition with
 * @returns a response object containing a status, status code, and data
 */
export async function updatePuzzle(
  name: string,
  puzzleData: Partial<PuzzleDefinition>
): Promise<PuzzleResult<undefined>> {
  const foundPuzzle = await PuzzleModel.findOne({ name: name });
  if (foundPuzzle === null) {
    return {
      status: "error",
      statusCode: 404,
      reason: "not-found",
      message: `No puzzle with puzzle name ${name} found`,
    };
  }
  const previousText = foundPuzzle.text;
  foundPuzzle.displayName = puzzleData.displayName || foundPuzzle.displayName;
  foundPuzzle.type = puzzleData.type || foundPuzzle.type;
  foundPuzzle.text = puzzleData.text || foundPuzzle.text;
  foundPuzzle.solutionKeyword =
    puzzleData.solutionKeyword || foundPuzzle.solutionKeyword;
  foundPuzzle.solutionDisplayText =
    puzzleData.solutionDisplayText || foundPuzzle.solutionDisplayText;
  foundPuzzle.set("hints", puzzleData.hints || foundPuzzle.hints);
  await foundPuzzle.save();
  if (foundPuzzle.text !== previousText) {
    await removeUnusedMedia(previousText);
  }
  return { status: "success", statusCode: 200 };
}

/**
 * Gets a page of the puzzles, in the order they were created.
 * @param query the page wanted
 * @returns the page of puzzles
 */
export async function listPuzzlesPage(query: PageQuery): Promise<Page<Puzzle>> {
  const page = await findPage(
    (conditions) => PuzzleModel.find(conditions),
    query
  );
  return {
    ...page,
    items: page.items.map((found) => {
      const puzzle = new Puzzle(found);
      puzzle.hints = found.hints.map((hint) => new PuzzleHint(hint));
      return puzzle;
    }),
  };
}

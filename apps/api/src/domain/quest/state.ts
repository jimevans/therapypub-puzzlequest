/** The progress of a quest. */
export const QuestStatus = {
  NOT_STARTED: 0,
  IN_PROGRESS: 1,
  COMPLETED: 2,
} as const;
export type QuestStatus = (typeof QuestStatus)[keyof typeof QuestStatus];

/** The progress of a puzzle within a quest. */
export const QuestPuzzleStatus = {
  UNAVAILABLE: 0,
  AWAITING_ACTIVATION: 1,
  IN_PROGRESS: 2,
  COMPLETED: 3,
} as const;
export type QuestPuzzleStatus =
  (typeof QuestPuzzleStatus)[keyof typeof QuestPuzzleStatus];

/**
 * The progress on one puzzle of a quest. The field names match the stored
 * quest, so the service can map between the two directly.
 */
export interface PuzzleState {
  /** The unique name of the puzzle. */
  readonly puzzleName: string;
  /** The progress on the puzzle. */
  readonly status: QuestPuzzleStatus;
  /** The index in the puzzle's hints of the next hint to reveal. */
  readonly nextHintToDisplay: number;
  /** The code that activates this puzzle in this quest. */
  readonly activationCode: string;
  /**
   * True if the stop activates itself as soon as the players reach it, with
   * no code to find. Its clock runs from then, as any stop's does.
   */
  readonly activatesItself?: boolean | null;
  /** When the puzzle became available to activate. */
  readonly startTime?: Date | null;
  /** When the puzzle was activated. */
  readonly activationTime?: Date | null;
  /** When the puzzle was solved, or skipped. */
  readonly endTime?: Date | null;
  /** True if an administrator skipped the puzzle rather than it being solved. */
  readonly skipped?: boolean | null;
  /**
   * How many of the puzzle's revealed hints carry no penalty, because an
   * administrator refunded them when resetting the puzzle.
   */
  readonly penaltyFreeHints?: number | null;
}

/** A time when an administrator paused a quest. */
export interface Pause {
  /** When the pause began. */
  readonly startTime: Date;
  /** When the quest resumed; absent while the pause goes on. */
  readonly endTime?: Date | null;
}

/** The progress on a quest. */
export interface QuestState {
  /** The progress on the quest as a whole. */
  readonly status: QuestStatus;
  /** The progress on each of the quest's puzzles, in order. */
  readonly puzzles: readonly PuzzleState[];
  /**
   * The times the quest has been paused, in order; the last may still be
   * going on. Missing means it never has been.
   */
  readonly pauses?: readonly Pause[];
}

/**
 * Determines whether a quest is paused now.
 * @param state the quest
 * @returns true if it is paused
 */
export function isPaused(state: QuestState): boolean {
  const last = state.pauses?.at(-1);
  return last !== undefined && !last.endTime;
}

/** A puzzle hint, as far as the rules of the game are concerned. */
export interface HintRule {
  /** The time penalty, in seconds, for revealing the hint. */
  readonly timePenalty: number;
}

/**
 * The parts of a puzzle definition that the rules need. The caller loads
 * them, so the domain never reads the database.
 */
export interface PuzzleRules {
  /** The keywords a correct solution must contain. */
  readonly solutionKeywords: readonly string[];
  /** The puzzle's hints, in the order they are revealed. */
  readonly hints: readonly HintRule[];
}

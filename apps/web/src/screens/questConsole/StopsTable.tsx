import type { Schemas } from "@questoffscreen/api-client";
import { useState } from "react";
import { Link } from "react-router";
import { ClockTime } from "../../quests/ClockTime";
import type { QrCodeStop } from "../../quests/QrCodeDialog";
import { QrCodeDialogWhenShown } from "../../quests/QrCodeDialogWhenShown";
import {
  QUEST_COMPLETED,
  QUEST_NOT_STARTED,
  STEP_AWAITING_ACTIVATION,
  STEP_COMPLETED,
  STEP_IN_PROGRESS,
} from "../../quests/status";
import { Button } from "../../ui/Button";
import adminStyles from "../admin/Admin.module.css";
import styles from "./QuestConsole.module.css";

type Entry = Schemas["QuestEntry"];
type QuestPuzzle = Entry["puzzles"][number];
type QuestStop = Schemas["QuestStop"];

interface StopsTableProps {
  questName: string;
  /** The quest's stops, as it defines them. */
  stops: QuestStop[];
  /** The entry whose progress to show. */
  entry: Entry;
  /**
   * Skips or resets a puzzle; missing when the entry's team or player has
   * been deleted, so there's no one to do it for.
   */
  onSkip?: (puzzle: QuestPuzzle) => void;
  onReset?: (puzzle: QuestPuzzle) => void;
}

/** What the code column says for a stop that activates itself. */
const NO_CODE = "None: starts when reached";

/** A puzzle's name as the quest shows it. */
export function puzzleLabel(puzzle: QuestPuzzle): string {
  return puzzle.displayName ?? puzzle.puzzleName;
}

/**
 * Every stop of the quest, in order, whether or not an entry's players have
 * reached it, with what the puzzle master needs to run it.
 */
export function StopsTable({
  questName,
  stops,
  entry,
  onSkip,
  onReset,
}: StopsTableProps) {
  const [shown, setShown] = useState<QrCodeStop | null>(null);
  const running = entry.status !== QUEST_NOT_STARTED;
  const clockOf = (puzzleName: string) =>
    entry.progress.puzzles.find((clock) => clock.puzzleName === puzzleName);
  // How each stop is defined; the entry has its progress.
  const stopOf = new Map(stops.map((stop) => [stop.puzzleName, stop]));

  return (
    <div className={styles.stopsBox}>
      <table id="stops" className={`${adminStyles.table} ${styles.stops}`}>
        <thead>
          <tr>
            <th>Stop</th>
            <th>Puzzle</th>
            <th>Status</th>
            <th className={adminStyles.secondary}>Code</th>
            <th className={adminStyles.secondary}>Hints</th>
            <th className={adminStyles.secondary}>Time</th>
            <th className={adminStyles.secondary}>Solution</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {entry.puzzles.map((puzzle, index) => {
            const label = puzzleLabel(puzzle);
            const clock = clockOf(puzzle.puzzleName);
            const stop = stopOf.get(puzzle.puzzleName);
            const activatesItself = stop?.activatesItself ?? false;
            const canSkip =
              entry.status !== QUEST_COMPLETED &&
              (puzzle.status === STEP_AWAITING_ACTIVATION ||
                puzzle.status === STEP_IN_PROGRESS);
            const canReset = running && puzzle.status === STEP_COMPLETED;
            return (
              <tr key={puzzle.puzzleName} data-puzzle-name={puzzle.puzzleName}>
                <td>{index + 1}</td>
                <td>
                  <Link to={`/puzzle/${encodeURIComponent(puzzle.puzzleName)}`}>
                    {label}
                  </Link>
                  {/* A phone has no room for the code's own column. */}
                  <span className={styles.phoneCode} aria-hidden="true">
                    {activatesItself ? NO_CODE : stop?.activationCode}
                  </span>
                </td>
                <td>{puzzle.statusDescription}</td>
                <td className={`${adminStyles.secondary} ${styles.code}`}>
                  {activatesItself ? (
                    NO_CODE
                  ) : (
                    // Shortened on screen, but whole to copy or hear; the QR
                    // code's dialog shows all of it.
                    <span
                      className={styles.shortCode}
                      title={stop?.activationCode}
                    >
                      {stop?.activationCode}
                    </span>
                  )}
                </td>
                <td className={adminStyles.secondary}>
                  {stop
                    ? `${puzzle.hintsRevealed} of ${stop.hints.length}`
                    : puzzle.hintsRevealed}
                </td>
                <td className={`${adminStyles.secondary} ${styles.time}`}>
                  {clock?.startTime ? (
                    <ClockTime clock={clock} show="total" />
                  ) : (
                    "–"
                  )}
                </td>
                <td className={adminStyles.secondary}>{stop?.solutionText}</td>
                <td className={adminStyles.rowActions}>
                  {stop && !activatesItself && (
                    <Button
                      aria-label={`QR code for ${label}`}
                      onPress={() =>
                        setShown({
                          number: index + 1,
                          puzzleName: puzzle.puzzleName,
                          label,
                          activationCode: stop.activationCode,
                        })
                      }
                    >
                      QR code
                    </Button>
                  )}
                  {canSkip && onSkip && (
                    <Button
                      aria-label={`Skip ${label}`}
                      onPress={() => onSkip(puzzle)}
                    >
                      Skip
                    </Button>
                  )}
                  {canReset && onReset && (
                    <Button
                      aria-label={`Reset ${label}`}
                      onPress={() => onReset(puzzle)}
                    >
                      Reset
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <QrCodeDialogWhenShown
        questName={questName}
        stop={shown}
        onClose={() => setShown(null)}
      />
    </div>
  );
}

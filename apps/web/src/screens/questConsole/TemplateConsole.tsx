import type { Schemas } from "@questoffscreen/api-client";
import { Link } from "react-router";
import adminStyles from "../admin/Admin.module.css";
import { GiveTemplate } from "./GiveTemplate";
import styles from "./QuestConsole.module.css";

type Quest = Schemas["Quest"];

/** What the code column says for a stop that starts without one. */
const NO_CODE = "None: starts when reached";

/**
 * A template's page: no one plays it, so there's nothing to run or follow,
 * only how it's defined, and what its copies get.
 */
export function TemplateConsole({ quest }: { quest: Quest }) {
  const encodedName = encodeURIComponent(quest.questName);
  const stops = quest.stops ?? [];
  const hasCards = stops.some((stop) => !stop.activatesItself);

  return (
    <>
      <div className={adminStyles.heading}>
        <h1>{quest.displayName}</h1>
      </div>
      <p>
        A template: no one plays it. Players get their own copies of it, with
        the same stops and codes.
      </p>

      <dl className={styles.summary}>
        <dt>Name</dt>
        <dd>{quest.questName}</dd>
        <dt>Copies</dt>
        <dd id="start-copies">
          {quest.startedBy === "copy"
            ? "Start as soon as they're made"
            : quest.startedBy === "phone"
              ? "Start when the player calls or texts the quest number"
              : "Start when staff start them"}
        </dd>
        <dt>New players</dt>
        <dd id="for-new-players">
          {quest.forNewPlayers ? "Each gets a copy" : "Don't get a copy"}
        </dd>
      </dl>

      <ul className={styles.links}>
        <li>
          <a
            id="run-book"
            href={`/api/v1/quests/${encodedName}/run-book`}
            download={`${quest.questName}.pdf`}
          >
            Run book (PDF)
          </a>
        </li>
        {hasCards && (
          <li>
            <a
              id="qr-cards"
              href={`/api/v1/quests/${encodedName}/qr-cards`}
              download={`${quest.questName}-qr-cards.pdf`}
            >
              QR cards to print (PDF)
            </a>
          </li>
        )}
        <li>
          <Link id="edit-quest" to={`/quest/${encodedName}/edit`}>
            Edit
          </Link>
        </li>
        <li>
          <Link id="copy-quest" to={`/quest/${encodedName}/copy`}>
            Copy for other players
          </Link>
        </li>
      </ul>

      <GiveTemplate questName={quest.questName} />

      <section className={styles.section}>
        <h2>Stops</h2>
        {stops.length === 0 ? (
          <p>No stops yet.</p>
        ) : (
          <table id="stops" className={`${adminStyles.table} ${styles.stops}`}>
            <thead>
              <tr>
                <th>Stop</th>
                <th>Puzzle</th>
                <th className={adminStyles.secondary}>Code</th>
                <th className={adminStyles.secondary}>Hints</th>
                <th className={adminStyles.secondary}>Solution</th>
              </tr>
            </thead>
            <tbody>
              {stops.map((stop, index) => (
                <tr key={stop.puzzleName} data-puzzle-name={stop.puzzleName}>
                  <td>{index + 1}</td>
                  <td>
                    <Link to={`/puzzle/${encodeURIComponent(stop.puzzleName)}`}>
                      {stop.displayName}
                    </Link>
                  </td>
                  <td className={`${adminStyles.secondary} ${styles.code}`}>
                    {stop.activatesItself ? (
                      NO_CODE
                    ) : (
                      <span
                        className={styles.shortCode}
                        title={stop.activationCode}
                      >
                        {stop.activationCode}
                      </span>
                    )}
                  </td>
                  <td className={adminStyles.secondary}>{stop.hints.length}</td>
                  <td className={adminStyles.secondary}>{stop.solutionText}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

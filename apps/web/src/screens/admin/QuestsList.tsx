import type { Schemas } from "@questoffscreen/api-client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api, dataOrThrow } from "../../api";
import { entrantName } from "../../quests/entrants";
import { LinkButton } from "../../ui/LinkButton";
import styles from "./Admin.module.css";
import {
  AdminList,
  DeleteButton,
  DeleteDialog,
  useDeletion,
} from "./AdminList";
import { allQuestsQuery } from "./listQueries";

type Quest = Schemas["Quest"];

const QUERY_KEY = ["quests"];

/** How many entrants a quest lists by name before giving only the count. */
const NAMED_ENTRANTS = 3;

/** Who plays the quest: their names, or how many there are. */
function entrantsOf({ entries }: Quest): string {
  return entries.length > NAMED_ENTRANTS
    ? `${entries.length} entrants`
    : entries.map(({ entrant }) => entrantName(entrant)).join(", ");
}

/**
 * How the quest is going: its entries' status when they're all at the same
 * point, otherwise how many are at each, such as "1 Completed, 1 In progress".
 */
function statusOf({ entries }: Quest): string {
  const counts = new Map<string, number>();
  for (const { statusDescription } of entries) {
    counts.set(statusDescription, (counts.get(statusDescription) ?? 0) + 1);
  }
  return counts.size === 1
    ? [...counts.keys()].join("")
    : [...counts].map(([status, count]) => `${count} ${status}`).join("; ");
}

/** The Copy and Delete buttons of a quest's or a template's row. */
function RowActions({
  quest,
  onDelete,
}: {
  quest: Quest;
  onDelete: () => void;
}) {
  return (
    <td className={styles.rowActions}>
      <LinkButton
        to={`/quest/${encodeURIComponent(quest.questName)}/copy`}
        aria-label={`Copy ${quest.displayName}`}
      >
        Copy
      </LinkButton>
      <DeleteButton name={quest.displayName} onPress={onDelete} />
    </td>
  );
}

/** A link to a quest's page, by the name players see. */
function QuestLink({ quest }: { quest: Quest }) {
  return (
    <Link to={`/quest/${encodeURIComponent(quest.questName)}`}>
      {quest.displayName}
    </Link>
  );
}

/**
 * Every quest, however far it has got; then the templates, which no one
 * plays. Players' copies of templates, which may be many (every new player
 * may get one), are left out unless asked for.
 */
export function QuestsList() {
  const quests = useQuery(allQuestsQuery);
  const [showCopies, setShowCopies] = useState(false);
  const flow = useDeletion<Quest>({
    queryKey: QUERY_KEY,
    remove: async ({ questName }) =>
      dataOrThrow(
        await api.DELETE("/quests/{questName}", {
          params: { path: { questName } },
        })
      ),
  });
  const all = quests.data ?? [];
  const templates = all.filter((quest) => quest.template);
  const copies = all.filter((quest) => quest.fromTemplate);
  const copiesOf = (template: Quest) =>
    copies.filter((copy) => copy.fromTemplate === template.questName).length;
  const shown = all.filter(
    (quest) => !quest.template && (showCopies || !quest.fromTemplate)
  );
  const templateNames = new Map(
    templates.map((template) => [template.questName, template.displayName])
  );

  return (
    <AdminList
      title="Quests"
      action={
        <LinkButton id="new-quest" to="/quest/new" variant="primary">
          New quest
        </LinkButton>
      }
      isEmpty={quests.data?.length === 0}
      emptyMessage="There are no quests yet."
      error={quests.error ?? flow.deletion.error}
    >
      {copies.length > 0 && (
        <label className={styles.filter}>
          <input
            id="show-copies"
            type="checkbox"
            checked={showCopies}
            onChange={(event) => setShowCopies(event.target.checked)}
          />{" "}
          Show players&apos; copies of templates ({copies.length})
        </label>
      )}
      {shown.length > 0 && (
        <table id="quests-table" className={styles.table}>
          <thead>
            <tr>
              <th>Quest</th>
              <th className={styles.secondary}>Name</th>
              <th>Entrants</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {shown.map((quest) => (
              <tr key={quest.questName} data-quest-name={quest.questName}>
                <td>
                  <QuestLink quest={quest} />
                  {quest.fromTemplate && (
                    <span className={styles.secondaryText}>
                      {" "}
                      Copy of{" "}
                      {templateNames.get(quest.fromTemplate) ??
                        quest.fromTemplate}
                    </span>
                  )}
                </td>
                <td className={styles.secondary}>{quest.questName}</td>
                <td>{entrantsOf(quest)}</td>
                <td>{statusOf(quest)}</td>
                <RowActions
                  quest={quest}
                  onDelete={() => flow.setAsking(quest)}
                />
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {templates.length > 0 && (
        <section
          className={styles.listSection}
          aria-labelledby="templates-heading"
        >
          <h2 id="templates-heading">Templates</h2>
          <table id="templates-table" className={styles.table}>
            <thead>
              <tr>
                <th>Template</th>
                <th className={styles.secondary}>Name</th>
                <th>Players&apos; copies</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {templates.map((template) => (
                <tr
                  key={template.questName}
                  data-quest-name={template.questName}
                >
                  <td>
                    <QuestLink quest={template} />
                  </td>
                  <td className={styles.secondary}>{template.questName}</td>
                  <td>{copiesOf(template)}</td>
                  <RowActions
                    quest={template}
                    onDelete={() => flow.setAsking(template)}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <DeleteDialog flow={flow} nameOf={({ displayName }) => displayName}>
        {flow.asking?.template
          ? "Players' copies of it are kept, and can still be played."
          : "Its players lose it at once, even if they're partway through. Its activity log is kept."}
      </DeleteDialog>
    </AdminList>
  );
}

import type { Schemas } from "@questoffscreen/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, dataOrThrow, messageOf } from "../../api";
import { Banner } from "../../ui/Banner";
import { Button } from "../../ui/Button";
import editorStyles from "../admin/quest/QuestEditor.module.css";
import { allQuestsQuery, allUsersQuery } from "../admin/listQueries";
import styles from "./QuestConsole.module.css";

type Given = Schemas["TemplateGiven"];

/**
 * Lists players by name, such as "Pat (pat), Sam (sam)".
 * @param copies the copies, each with its player's user name
 * @param nameOf each user name's display name
 * @returns the list
 */
function playersOf(
  copies: Given["given"],
  nameOf: (userName: string) => string
): string {
  return copies.map(({ player }) => `${nameOf(player)} (${player})`).join(", ");
}

/**
 * Gives players their own copies of a template: the players are chosen one
 * by one, then all get copies at once. Says who got one, and who already
 * had one.
 */
export function GiveTemplate({ questName }: { questName: string }) {
  const queryClient = useQueryClient();
  const users = useQuery(allUsersQuery);
  const [chosen, setChosen] = useState<string[]>([]);
  const [choice, setChoice] = useState("");
  const give = useMutation({
    mutationFn: async (players: string[]) =>
      dataOrThrow(
        await api.POST("/quests/{questName}/assignments", {
          params: { path: { questName } },
          body: { players },
        })
      ),
    onSuccess: () => {
      setChosen([]);
      // The copies are quests of their own, counted on the list.
      void queryClient.invalidateQueries({
        queryKey: allQuestsQuery.queryKey,
      });
    },
  });
  const nameOf = (userName: string) =>
    users.data?.find((user) => user.userName === userName)?.displayName ??
    userName;

  return (
    <section
      id="give-template"
      className={styles.section}
      aria-labelledby="give-template-heading"
    >
      <h2 id="give-template-heading">Give to players</h2>
      <p className={editorStyles.note}>
        Each player gets their own copy, with the same stops and codes, which
        only they play. A player who already has one keeps it.
      </p>
      {give.isError && <Banner tone="danger">{messageOf(give.error)}</Banner>}
      {give.data && (
        <Banner>
          <span id="give-result">
            {give.data.given.length > 0 &&
              `Copies for ${playersOf(give.data.given, nameOf)}. `}
            {give.data.alreadyHad.length > 0 &&
              `Already had one: ${playersOf(give.data.alreadyHad, nameOf)}.`}
          </span>
        </Banner>
      )}
      {chosen.length > 0 && (
        <ul id="chosen-players" className={styles.chosen}>
          {chosen.map((userName) => (
            <li key={userName}>
              {nameOf(userName)} ({userName}){" "}
              <Button
                aria-label={`Remove ${nameOf(userName)}`}
                onPress={() =>
                  setChosen(chosen.filter((name) => name !== userName))
                }
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {users.isError ? (
        <Banner tone="danger">{messageOf(users.error)}</Banner>
      ) : !users.data ? (
        <p>Loading the players…</p>
      ) : (
        <div className={editorStyles.addEntrant}>
          <div className={editorStyles.field}>
            <label htmlFor="player-choice">Add a player</label>
            <select
              id="player-choice"
              className={editorStyles.select}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">Choose…</option>
              {users.data
                .filter((user) => !chosen.includes(user.userName))
                .map((user) => (
                  <option key={user.userName} value={user.userName}>
                    {user.displayName} ({user.userName})
                  </option>
                ))}
            </select>
          </div>
          <Button
            isDisabled={!choice}
            onPress={() => {
              setChosen([...chosen, choice]);
              setChoice("");
            }}
          >
            Add
          </Button>
        </div>
      )}
      <div>
        <Button
          id="give-copies"
          variant="primary"
          isDisabled={chosen.length === 0}
          isPending={give.isPending}
          onPress={() => give.mutate(chosen)}
        >
          {chosen.length === 1
            ? "Give 1 player a copy"
            : `Give ${chosen.length} players copies`}
        </Button>
      </div>
    </section>
  );
}

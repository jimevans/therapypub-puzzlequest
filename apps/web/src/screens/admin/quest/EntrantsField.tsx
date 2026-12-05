import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Control, useFieldArray } from "react-hook-form";
import { messageOf } from "../../../api";
import { Banner } from "../../../ui/Banner";
import { Button } from "../../../ui/Button";
import { SortableList } from "../../../ui/SortableList";
import { allTeamsQuery, allUsersQuery } from "../listQueries";
import styles from "./QuestEditor.module.css";
import type { EntrantValues } from "./questForm";

/** A form with a list of entrants, as the editor's and the copy's are. */
interface WithEntrants {
  entrants: EntrantValues[];
}

/** The teams and players playing the quest, in order. */
export function EntrantsField<Values extends WithEntrants>({
  control,
  error,
}: {
  control: Control<Values>;
  error?: string;
}) {
  const users = useQuery(allUsersQuery);
  const teams = useQuery(allTeamsQuery);
  const { fields, append, remove, move } = useFieldArray({
    // React Hook Form can't tell that every such form's "entrants" is this
    // list, so it's told.
    control: control as unknown as Control<WithEntrants>,
    name: "entrants",
    rules: {
      validate: (entrants) => entrants.length > 0 || "Add a team or a player",
    },
  });
  // The team or player chosen to add, as "team:name" or "player:name".
  const [choice, setChoice] = useState("");
  const added = new Set(fields.map((field) => `${field.kind}:${field.name}`));
  const errorId = "entrants-error";

  const add = () => {
    const [kind, ...rest] = choice.split(":");
    const name = rest.join(":");
    const label =
      kind === "team"
        ? `${teams.data?.find((team) => team.teamName === name)?.displayName ?? name} (team)`
        : `${users.data?.find((user) => user.userName === name)?.displayName ?? name} (player)`;
    append({
      kind: kind as EntrantValues["kind"],
      name,
      label,
      started: false,
    });
    setChoice("");
  };

  return (
    <fieldset
      id="entrants"
      className={styles.stops}
      aria-describedby={error ? errorId : undefined}
    >
      <legend>Entrants</legend>
      <p className={styles.note}>
        The teams and players who play it, each with its own progress through
        the same stops: more than one makes it a race. A player can be in only
        one of them.
      </p>
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
      {fields.length === 0 ? (
        <p>No entrants yet.</p>
      ) : (
        <SortableList
          items={fields}
          getId={(field) => field.id}
          label={(field) => field.label}
          onMove={move}
          className={styles.stopList}
          renderItem={(field, index, handle) => (
            <div
              className={styles.stop}
              data-entrant={`${field.kind}:${field.name}`}
            >
              {handle}
              <span className={styles.stopNumber}>{index + 1}</span>
              <span className={styles.stopName}>{field.label}</span>
              <span className={styles.stopActions}>
                <Button
                  aria-label={`Move ${field.label} up`}
                  isDisabled={index === 0}
                  onPress={() => move(index, index - 1)}
                >
                  Up
                </Button>
                <Button
                  aria-label={`Move ${field.label} down`}
                  isDisabled={index === fields.length - 1}
                  onPress={() => move(index, index + 1)}
                >
                  Down
                </Button>
                {/* Once it has started, resetting its entry comes first. */}
                {field.started ? (
                  <span className={styles.fixedMark}>Started</span>
                ) : (
                  <Button
                    aria-label={`Remove ${field.label}`}
                    onPress={() => remove(index)}
                  >
                    Remove
                  </Button>
                )}
              </span>
            </div>
          )}
        />
      )}
      {users.isError || teams.isError ? (
        <Banner tone="danger">
          {messageOf((users.error ?? teams.error) as Error)}
        </Banner>
      ) : !users.data || !teams.data ? (
        <p>Loading the teams and players…</p>
      ) : (
        <div className={styles.addEntrant}>
          <div className={styles.field}>
            <label htmlFor="entrant-choice">Add a team or player</label>
            <select
              id="entrant-choice"
              className={styles.select}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">Choose…</option>
              <optgroup label="Teams">
                {teams.data
                  .filter((team) => !added.has(`team:${team.teamName}`))
                  .map((team) => (
                    <option key={team.teamName} value={`team:${team.teamName}`}>
                      {team.displayName} ({team.teamName})
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Players">
                {users.data
                  .filter((user) => !added.has(`player:${user.userName}`))
                  .map((user) => (
                    <option
                      key={user.userName}
                      value={`player:${user.userName}`}
                    >
                      {user.displayName} ({user.userName})
                    </option>
                  ))}
              </optgroup>
            </select>
          </div>
          <Button id="add-entrant" isDisabled={choice === ""} onPress={add}>
            Add
          </Button>
        </div>
      )}
    </fieldset>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, messageOf } from "../../../api";
import { fieldErrorsOf } from "../../../fieldErrors";
import { questQuery } from "../../../quests/queries";
import { Banner } from "../../../ui/Banner";
import { Button } from "../../../ui/Button";
import { FormTextField } from "../../../ui/FormTextField";
import { LEAVING_SAVED, LeaveWarning } from "../../../ui/LeaveWarning";
import { SortableList } from "../../../ui/SortableList";
import { allQuestsQuery } from "../listQueries";
import { EntrantsField } from "./EntrantsField";
import { PuzzlePicker } from "./PuzzlePicker";
import styles from "./QuestEditor.module.css";
import {
  type Quest,
  type QuestFormValues,
  formFieldOf,
  formValuesOf,
  isCompleted,
  reachedCount,
  saveQuest,
} from "./questForm";

const questPath = (name: string) => `/quest/${encodeURIComponent(name)}`;

function EditorForm({ quest }: { quest?: Quest }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [picking, setPicking] = useState(false);
  const {
    control,
    register,
    handleSubmit,
    setError,
    getValues,
    setValue,
    formState: { isDirty, errors },
  } = useForm<QuestFormValues>({ defaultValues: formValuesOf(quest) });
  const { fields, append, remove, move } = useFieldArray({
    control,
    name: "stops",
  });
  // Re-renders as the stops' settings change, so each stop shows what its
  // own setting means.
  const stopValues = useWatch({ control, name: "stops" });
  const isTemplate = useWatch({ control, name: "isTemplate" });
  // A quest that players are in can't become a template, which has none:
  // removing them is a step of its own.
  const canBeTemplate = !quest || quest.entries.length === 0;
  const completed = isCompleted(quest);
  const fixed = completed ? fields.length : reachedCount(quest);

  const save = useMutation({
    mutationFn: (values: QuestFormValues) => saveQuest(values, quest),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: allQuestsQuery.queryKey }),
    // The changes are saved, so there's nothing to ask about leaving.
    onSuccess: (name) => navigate(questPath(name), { state: LEAVING_SAVED }),
    onError: (error) => {
      fieldErrorsOf(error).forEach(({ field, message }) =>
        setError(formFieldOf(field), { message })
      );
    },
  });
  const showBanner = save.error && fieldErrorsOf(save.error).length === 0;

  return (
    <>
      <h1>{quest ? `Edit ${quest.displayName}` : "New quest"}</h1>
      {showBanner && <Banner tone="danger">{messageOf(save.error)}</Banner>}
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          void handleSubmit((values) => save.mutate(values))(event);
        }}
      >
        {quest ? (
          <p>Name: {quest.questName}</p>
        ) : (
          <FormTextField
            control={control}
            name="questName"
            rules={{
              required: "Enter a name",
              validate: (name) =>
                !String(name).includes("/") || 'A name can\'t contain "/"',
            }}
            id="quest-name"
            label="Name"
            description="Part of the quest's address, and can't be changed."
            inputProps={{ autoCapitalize: "none", autoCorrect: "off" }}
          />
        )}
        <FormTextField
          control={control}
          name="displayName"
          rules={{ required: "Enter a display name" }}
          id="display-name"
          label="Display name"
          description="What players see."
        />
        <fieldset id="who-plays" className={styles.field}>
          <legend>Who plays it</legend>
          {canBeTemplate && (
            <>
              <label>
                <input
                  type="checkbox"
                  aria-describedby="template-description"
                  {...register("isTemplate", {
                    // Only a template's copies can start as they're made.
                    onChange: (event: { target: { checked: boolean } }) => {
                      if (
                        !event.target.checked &&
                        getValues("startedBy") === "copy"
                      ) {
                        setValue("startedBy", "staff");
                      }
                    },
                  })}
                />{" "}
                Template
              </label>
              <p id="template-description" className={styles.note}>
                No one plays a template. Players get their own copies of it.
              </p>
            </>
          )}
          {isTemplate ? (
            <label>
              <input type="checkbox" {...register("forNewPlayers")} /> Give a
              copy to every new player
            </label>
          ) : (
            <EntrantsField
              control={control}
              error={errors.entrants?.message ?? errors.entrants?.root?.message}
            />
          )}
        </fieldset>

        <fieldset id="how-it-starts" className={styles.field}>
          <legend>How it starts</legend>
          <label>
            <input type="radio" value="staff" {...register("startedBy")} />{" "}
            Staff start it, from the quest&apos;s console
          </label>
          <label>
            <input type="radio" value="phone" {...register("startedBy")} />{" "}
            Players start it by calling or texting the quest number
          </label>
          {isTemplate && (
            <label>
              <input type="radio" value="copy" {...register("startedBy")} />{" "}
              Each copy starts as soon as a player gets it
            </label>
          )}
          <p className={styles.note}>
            Staff can always start it from the console.
            {isTemplate ? " Each player's copy starts this way." : ""}
          </p>
        </fieldset>

        <fieldset id="who-follows" className={styles.field}>
          <legend>Who can follow it</legend>
          <label>
            <input
              type="checkbox"
              aria-describedby="private-description"
              {...register("isPrivate")}
            />{" "}
            Private
          </label>
          <p id="private-description" className={styles.note}>
            Only its players and staff can follow it. Otherwise anyone can.
          </p>
        </fieldset>

        <fieldset id="stops" className={styles.stops}>
          <legend>Stops</legend>
          {completed ? (
            <p className={styles.note}>
              The quest is completed, so its stops can&apos;t change until
              it&apos;s reset.
            </p>
          ) : fixed > 0 ? (
            <p className={styles.note}>
              The players have reached the first{" "}
              {fixed === 1 ? "stop" : `${fixed} stops`}, so{" "}
              {fixed === 1 ? "it stays" : "they stay"} in place. Later stops can
              still change.
            </p>
          ) : (
            <p className={styles.note}>
              Players reach them in this order, one at a time.
            </p>
          )}
          {errors.stops?.message && (
            <p className={styles.error}>{errors.stops.message}</p>
          )}
          {fields.length === 0 ? (
            <p>No stops yet.</p>
          ) : (
            <SortableList
              items={fields}
              getId={(field) => field.id}
              label={(field) => field.displayName}
              fixedCount={fixed}
              onMove={move}
              className={styles.stopList}
              renderItem={(field, index, handle) => {
                const isFixed = index < fixed;
                const activatesItself =
                  stopValues[index]?.activatesItself ?? false;
                return (
                  <div
                    className={styles.stop}
                    data-puzzle-name={field.puzzleName}
                  >
                    {handle ?? (
                      <span className={styles.fixedMark}>Reached</span>
                    )}
                    <span className={styles.stopNumber}>{index + 1}</span>
                    <span className={styles.stopName}>
                      <Link
                        to={`/puzzle/${encodeURIComponent(field.puzzleName)}`}
                      >
                        {field.displayName}
                      </Link>
                      <span className={styles.secondaryText}>
                        {activatesItself
                          ? "No code: starts when the players reach it"
                          : (field.activationCode ??
                            "Code assigned when saved")}
                      </span>
                      <label className={styles.activatesItself}>
                        <input
                          type="checkbox"
                          {...register(`stops.${index}.activatesItself`)}
                          aria-label={`${field.displayName} starts without a code`}
                        />{" "}
                        Starts without a code
                      </label>
                      {!activatesItself && (
                        <label className={styles.cardWord}>
                          <span>Card word</span>
                          <input
                            {...register(`stops.${index}.cardWord`)}
                            aria-label={`Card word for ${field.displayName}`}
                            maxLength={40}
                            autoComplete="off"
                          />
                        </label>
                      )}
                    </span>
                    {!isFixed && (
                      <span className={styles.stopActions}>
                        <Button
                          aria-label={`Move ${field.displayName} up`}
                          isDisabled={index <= fixed}
                          onPress={() => move(index, index - 1)}
                        >
                          Up
                        </Button>
                        <Button
                          aria-label={`Move ${field.displayName} down`}
                          isDisabled={index === fields.length - 1}
                          onPress={() => move(index, index + 1)}
                        >
                          Down
                        </Button>
                        <Button
                          aria-label={`Remove ${field.displayName}`}
                          onPress={() => remove(index)}
                        >
                          Remove
                        </Button>
                      </span>
                    )}
                  </div>
                );
              }}
            />
          )}
          {!completed && (
            <Button id="add-puzzles" onPress={() => setPicking(true)}>
              Add puzzles
            </Button>
          )}
        </fieldset>

        <div className={styles.actions}>
          <Button
            id="save-quest"
            type="submit"
            variant="primary"
            isPending={save.isPending}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          <Link to={quest ? questPath(quest.questName) : "/quests"}>
            Cancel
          </Link>
        </div>
      </form>
      <PuzzlePicker
        isOpen={picking}
        inQuest={new Set(fields.map((field) => field.puzzleName))}
        onCancel={() => setPicking(false)}
        onAdd={(puzzles) => {
          append(
            puzzles.map((puzzle) => ({
              puzzleName: puzzle.puzzleName,
              displayName: puzzle.displayName,
              cardWord: "",
              activatesItself: false,
            }))
          );
          setPicking(false);
        }}
      />
      <LeaveWarning when={isDirty} />
    </>
  );
}

/** Creating a quest, or changing one. */
export function QuestEditor() {
  const name = useParams().name;
  const quest = useQuery({
    ...questQuery(name ?? ""),
    enabled: name !== undefined,
  });
  const gone = quest.error instanceof ApiError && quest.error.status === 404;

  return (
    <>
      <title>
        {`${name === undefined ? "New quest" : "Edit quest"} · Quest Offscreen`}
      </title>
      {name === undefined ? (
        <EditorForm />
      ) : gone ? (
        <>
          <h1>Quest not found</h1>
          <Link to="/quests">See every quest</Link>
        </>
      ) : quest.data ? (
        // Editing starts from the quest as it was when the editor opened, and
        // isn't replaced when the data is fetched again, so nothing typed is
        // lost. The key starts afresh if the editor moves to another quest.
        <EditorForm key={quest.data.questName} quest={quest.data} />
      ) : (
        quest.isError && <Banner tone="danger">{messageOf(quest.error)}</Banner>
      )}
    </>
  );
}

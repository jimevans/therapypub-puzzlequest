import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, messageOf } from "../../../api";
import { fieldErrorsOf } from "../../../fieldErrors";
import { questQuery } from "../../../quests/queries";
import { Banner } from "../../../ui/Banner";
import { Button } from "../../../ui/Button";
import { FormTextField } from "../../../ui/FormTextField";
import { LEAVING_SAVED, LeaveWarning } from "../../../ui/LeaveWarning";
import { allQuestsQuery } from "../listQueries";
import { EntrantsField } from "./EntrantsField";
import styles from "./QuestEditor.module.css";
import {
  type CopyFormValues,
  type Quest,
  copyQuest,
  formFieldOf,
  stopsOf,
} from "./questForm";

const questPath = (name: string) => `/quest/${encodeURIComponent(name)}`;

function CopyForm({ quest }: { quest: Quest }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { isDirty, errors },
  } = useForm<CopyFormValues>({
    defaultValues: {
      questName: "",
      displayName: quest.displayName,
      entrants: [],
      keepActivationCodes: true,
    },
  });
  const stopCount = stopsOf(quest).length;

  const copy = useMutation({
    mutationFn: (values: CopyFormValues) => copyQuest(quest.questName, values),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: allQuestsQuery.queryKey }),
    // The copy is made, so there's nothing to ask about leaving.
    onSuccess: (name) => navigate(questPath(name), { state: LEAVING_SAVED }),
    onError: (error) => {
      fieldErrorsOf(error).forEach(({ field, message }) => {
        const formField = formFieldOf(field);
        if (
          formField === "questName" ||
          formField === "displayName" ||
          formField === "entrants"
        ) {
          setError(formField, { message });
        }
      });
    },
  });
  const showBanner = copy.error && fieldErrorsOf(copy.error).length === 0;

  return (
    <>
      <h1>{`Copy ${quest.displayName}`}</h1>
      <p>
        A new quest with the same{" "}
        {stopCount === 1 ? "stop" : `${stopCount} stops`} in the same order,
        with their card words, the same privacy and texting setting, and the
        puzzle master&apos;s challenges. Its teams and players start from the
        beginning; nothing of this quest&apos;s play is copied.
      </p>
      {showBanner && <Banner tone="danger">{messageOf(copy.error)}</Banner>}
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          void handleSubmit((values) => copy.mutate(values))(event);
        }}
      >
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
          description="Part of the copy's address, and can't be changed."
          inputProps={{ autoCapitalize: "none", autoCorrect: "off" }}
        />
        <FormTextField
          control={control}
          name="displayName"
          rules={{ required: "Enter a display name" }}
          id="display-name"
          label="Display name"
          description="What players see."
        />

        <EntrantsField
          control={control}
          error={errors.entrants?.message ?? errors.entrants?.root?.message}
        />

        <div className={styles.field}>
          <label>
            <input
              type="checkbox"
              aria-describedby="keep-codes-description"
              {...register("keepActivationCodes")}
            />{" "}
            Keep the activation codes
          </label>
          <p id="keep-codes-description" className={styles.note}>
            The copy&apos;s stops use the same codes, so the same printed QR
            cards work for both quests. Untick to give each stop a new code, and
            print the copy&apos;s own cards.
          </p>
        </div>

        <div className={styles.actions}>
          <Button
            id="save-copy"
            type="submit"
            variant="primary"
            isPending={copy.isPending}
          >
            {copy.isPending ? "Copying…" : "Copy"}
          </Button>
          <Link to={questPath(quest.questName)}>Cancel</Link>
        </div>
      </form>
      <LeaveWarning when={isDirty} />
    </>
  );
}

/** Copying a quest, for other teams or players to play from the start. */
export function CopyQuest() {
  const name = useParams().name ?? "";
  const quest = useQuery(questQuery(name));
  const gone = quest.error instanceof ApiError && quest.error.status === 404;

  return (
    <>
      <title>Copy quest · Quest Offscreen</title>
      {gone ? (
        <>
          <h1>Quest not found</h1>
          <Link to="/quests">See every quest</Link>
        </>
      ) : quest.data ? (
        <CopyForm key={quest.data.questName} quest={quest.data} />
      ) : (
        quest.isError && <Banner tone="danger">{messageOf(quest.error)}</Banner>
      )}
    </>
  );
}

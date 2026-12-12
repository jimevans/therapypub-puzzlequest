import type { Schemas } from "@questoffscreen/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, api, dataOrThrow, messageOf } from "../../api";
import { isAdministrator, useSession } from "../../session";
import { fieldErrorsOf } from "../../fieldErrors";
import { Banner } from "../../ui/Banner";
import { Button } from "../../ui/Button";
import { FormTextField } from "../../ui/FormTextField";
import styles from "./Account.module.css";
import { UserFields } from "./UserFields";
import { type AccountFormValues, formatPhone } from "./accountForm";
import { userQuery } from "./userQuery";

/**
 * Says whether a form changes a user's email address, which, for their own,
 * needs their current password. Addresses are kept in lower case.
 * @param user the user
 * @param email the address in the form
 * @returns true if it's a different address
 */
function changesEmail(user: Schemas["User"], email: string): boolean {
  return email.trim().toLowerCase() !== user.email;
}

function EditForm({
  user,
  canChooseRole,
  isOwnProfile,
}: {
  user: Schemas["User"];
  canChooseRole: boolean;
  /** True if the signed-in user is editing their own details. */
  isOwnProfile: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const profilePath = `/user/${encodeURIComponent(user.userName)}`;
  const { control, register, handleSubmit, setError } =
    useForm<AccountFormValues>({
      defaultValues: {
        userName: user.userName,
        displayName: user.displayName,
        email: user.email,
        phone: formatPhone(user.phone),
        sms: user.sms,
        password: "",
        confirmPassword: "",
        currentPassword: "",
        role: user.role,
        keep: user.keep ?? false,
      },
    });
  // Re-renders as the email address is typed, to ask for the password
  // only once it differs.
  const email = useWatch({ control, name: "email" });
  const needsPassword = isOwnProfile && changesEmail(user, email);
  const save = useMutation({
    mutationFn: async ({
      displayName,
      email,
      phone,
      sms,
      role,
      keep,
      currentPassword,
    }: AccountFormValues) =>
      dataOrThrow(
        await api.PATCH("/users/{userName}", {
          params: { path: { userName: user.userName } },
          body: {
            displayName,
            email,
            phone,
            sms,
            ...(canChooseRole ? { role, keep } : {}),
            ...(isOwnProfile && changesEmail(user, email)
              ? { currentPassword }
              : {}),
          },
        })
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries(userQuery(user.userName)),
        queryClient.invalidateQueries({ queryKey: ["session"] }),
      ]);
      await navigate(profilePath);
    },
    onError: (error) => {
      fieldErrorsOf<keyof AccountFormValues>(error).forEach(
        ({ field, message }) => setError(field, { message })
      );
    },
  });
  const showBanner = save.error && fieldErrorsOf(save.error).length === 0;

  return (
    <>
      <h1>Edit details</h1>
      <p>User name: {user.userName}</p>
      {showBanner && <Banner tone="danger">{messageOf(save.error)}</Banner>}
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          void handleSubmit((values) => save.mutate(values))(event);
        }}
      >
        <UserFields
          control={control}
          register={register}
          isEditing
          canChooseRole={canChooseRole}
        />
        {canChooseRole && (
          <div className={styles.checkbox}>
            <input id="keep" type="checkbox" {...register("keep")} />
            <label htmlFor="keep">
              Keep this account: never remove it as unused
            </label>
          </div>
        )}
        {needsPassword && (
          <FormTextField
            control={control}
            name="currentPassword"
            rules={{
              required:
                "Enter your current password to change your email address",
            }}
            id="current-password"
            label="Current password"
            description="Needed to change your email address."
            type="password"
            autoComplete="current-password"
          />
        )}
        <Button
          id="save-profile"
          type="submit"
          variant="primary"
          isPending={save.isPending}
        >
          Save
        </Button>
      </form>
      <Link to={profilePath}>Cancel</Link>
    </>
  );
}

/** Edits a user's details: their own, or anyone's for an administrator. */
export function EditProfile() {
  const userName = useParams().userName ?? "";
  const session = useSession();
  const user = useQuery(userQuery(userName));
  const gone = user.error instanceof ApiError && user.error.status === 404;

  return (
    <>
      <title>Edit details · Quest Offscreen</title>
      {gone ? (
        <>
          <h1>User not found</h1>
          <a href="/">Go to the home page</a>
        </>
      ) : user.data && session.data !== undefined ? (
        <EditForm
          user={user.data}
          canChooseRole={isAdministrator(session.data?.user)}
          isOwnProfile={session.data?.user.userName === user.data.userName}
        />
      ) : (
        user.isError && <Banner tone="danger">{messageOf(user.error)}</Banner>
      )}
    </>
  );
}

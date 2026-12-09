import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../../api";
import {
  aUser,
  asAdminQuest,
  ok,
  refusal,
  withOneEntry,
} from "../../../test/fakes";
import { CopyQuest } from "./CopyQuest";

function stop(puzzleName: string) {
  return {
    puzzleName,
    displayName: `The ${puzzleName}`,
    status: "completed",
    statusDescription: "Completed",
    hintsRevealed: 0,
    activationCode: `${puzzleName}-code`,
    activationTime: null,
    startTime: null,
    endTime: null,
    skipped: false,
    hints: [],
  };
}

/** A quest the Reds are playing, which is copied for someone else. */
const QUEST = asAdminQuest(
  withOneEntry({
    questName: "trail",
    displayName: "The Trail",
    status: "inProgress",
    statusDescription: "In progress",
    paused: false,
    messages: [],
    challenge: null,
    puzzles: [stop("riddle"), stop("cipher")],
    progress: {
      startTime: null,
      endTime: null,
      running: true,
      clockStart: null,
      elapsedMs: 0,
      penaltyMs: 0,
      totalMs: 0,
      puzzles: [],
    },
  })
);

/**
 * Has the API answer with the quest, if there is one, and everyone.
 * @param found whether the quest exists
 */
function apiWith(found = true) {
  return vi.spyOn(api, "GET").mockImplementation((async (path: string) => {
    switch (path) {
      case "/quests/{questName}":
        return found ? ok(QUEST) : refusal("not-found", "No such quest");
      case "/users":
        return ok({
          items: [aUser({ userName: "pat", displayName: "Pat" })],
          next: null,
        });
      case "/teams":
        return ok({
          items: [{ teamName: "blues", displayName: "The Blues", members: [] }],
          next: null,
        });
      default:
        return refusal("not-found", "Not here");
    }
  }) as never);
}

function show(path: string) {
  const router = createMemoryRouter(
    [
      { path: "/quests", element: <h1>Every quest</h1> },
      { path: "/quest/:name/copy", element: <CopyQuest /> },
      { path: "/quest/:name", element: <h1>The console</h1> },
    ],
    { initialEntries: [path] }
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  return router;
}

/** Fills in the copy's name and adds the Blues to play it. */
async function fillIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Name"), "trail-blues");
  await waitFor(() =>
    expect(
      screen.getByRole("option", { name: "The Blues (blues)" })
    ).toBeInTheDocument()
  );
  await user.selectOptions(
    screen.getByLabelText("Add a team or player"),
    "team:blues"
  );
  await user.click(screen.getByRole("button", { name: "Add" }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("copying a quest", () => {
  it("copies it for new entrants, keeping its codes, and opens the copy", async () => {
    const user = userEvent.setup();
    apiWith();
    const post = vi
      .spyOn(api, "POST")
      .mockResolvedValue(
        ok({ ...QUEST, questName: "trail-blues" }, 201) as never
      );
    const router = show("/quest/trail/copy");

    expect(
      await screen.findByRole("heading", { name: "Copy The Trail" })
    ).toBeVisible();
    expect(screen.getByText(/the same 2 stops/)).toBeVisible();
    expect(screen.getByLabelText("Display name")).toHaveValue("The Trail");
    expect(screen.getByLabelText("Keep the activation codes")).toBeChecked();
    await fillIn(user);
    await user.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quest/trail-blues")
    );
    expect(post).toHaveBeenCalledWith("/quests/{questName}/copies", {
      params: { path: { questName: "trail" } },
      body: {
        questName: "trail-blues",
        displayName: "The Trail",
        entrants: [{ kind: "team", name: "blues" }],
        keepActivationCodes: true,
      },
    });
  });

  it("gives the copy new codes when asked", async () => {
    const user = userEvent.setup();
    apiWith();
    const post = vi
      .spyOn(api, "POST")
      .mockResolvedValue(
        ok({ ...QUEST, questName: "trail-blues" }, 201) as never
      );
    show("/quest/trail/copy");

    await fillIn(user);
    await user.click(screen.getByLabelText("Keep the activation codes"));
    await user.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({
      body: { keepActivationCodes: false },
    });
  });

  it("says what's missing, without copying", async () => {
    const user = userEvent.setup();
    apiWith();
    const post = vi.spyOn(api, "POST");
    show("/quest/trail/copy");

    await user.clear(await screen.findByLabelText("Display name"));
    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(await screen.findByText("Enter a name")).toBeVisible();
    expect(screen.getByText("Enter a display name")).toBeVisible();
    expect(screen.getByText("Add a team or a player")).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });

  it("shows the server's objection beside the field", async () => {
    const user = userEvent.setup();
    apiWith();
    vi.spyOn(api, "POST").mockResolvedValue(
      refusal("already-exists", "A quest named trail-blues already exists", [
        { path: "body.questName", message: "Already taken" },
      ]) as never
    );
    show("/quest/trail/copy");

    await fillIn(user);
    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(await screen.findByText("Already taken")).toBeVisible();
  });

  it("shows a refusal about no field in a banner", async () => {
    const user = userEvent.setup();
    apiWith();
    vi.spyOn(api, "POST").mockResolvedValue(
      refusal("not-found", "Quest with name trail does not exist") as never
    );
    show("/quest/trail/copy");

    await fillIn(user);
    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(
      await screen.findByText("Quest with name trail does not exist")
    ).toBeVisible();
  });

  it("says when the quest isn't there", async () => {
    apiWith(false);
    show("/quest/gone/copy");

    expect(
      await screen.findByRole("heading", { name: "Quest not found" })
    ).toBeVisible();
  });
});

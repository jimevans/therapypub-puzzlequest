import type { Schemas } from "@questoffscreen/api-client";
import { api, dataOrThrow } from "../../../api";
import { entrantLabel } from "../../../quests/entrants";
import {
  QUEST_COMPLETED,
  QUEST_NOT_STARTED,
  STEP_NOT_REACHED,
} from "../../../quests/status";

export type Quest = Schemas["Quest"];

/** A team or player playing the quest, as the editor holds it. */
export interface EntrantValues {
  kind: Schemas["EntrantKind"];
  /** The user name or team name. */
  name: string;
  /** What to call it on screen, such as "The Reds (team)". */
  label: string;
  /**
   * Whether its entry has started, so it can't be removed until the entry is
   * reset.
   */
  started: boolean;
}

/** One of the quest's stops, as the editor holds it. */
export interface StopValues {
  puzzleName: string;
  displayName: string;
  /** Missing for a puzzle just added: it gets one when the quest is saved. */
  activationCode?: string;
  /**
   * The word or phrase on the stop's QR card, for the cards' mini-game; empty
   * for none.
   */
  cardWord: string;
  /**
   * Whether the stop starts as soon as the players reach it, with no code to
   * find; it then has no QR card.
   */
  activatesItself: boolean;
}

/** What the quest editor asks. */
export interface QuestFormValues {
  /** The quest's name, which is in its address. */
  questName: string;
  displayName: string;
  /** Whether only its players, staff, and those given a link can follow it. */
  isPrivate: boolean;
  /**
   * Whether it's a template: no one plays it, and players get copies of it.
   * A template has no teams or players.
   */
  isTemplate: boolean;
  /**
   * How it starts: by staff, by the players calling or texting the quest
   * number, or,
   * for a template, each copy as soon as it's made.
   */
  startedBy: Quest["startedBy"] & string;
  /** For a template: whether every new player gets a copy. */
  forNewPlayers: boolean;
  /** The teams and players playing it, in order; at least one, unless it's a template. */
  entrants: EntrantValues[];
  stops: StopValues[];
}

/**
 * The editor's starting values.
 * @param quest the quest to edit, or undefined for a new one
 * @returns the form's values
 */
export function formValuesOf(quest?: Quest): QuestFormValues {
  return {
    questName: quest?.questName ?? "",
    displayName: quest?.displayName ?? "",
    isPrivate: quest?.visibility === "private",
    isTemplate: quest?.template ?? false,
    startedBy: quest?.startedBy ?? "staff",
    forNewPlayers: quest?.forNewPlayers ?? false,
    // A deleted team or player has no name to send, so it can't stay.
    entrants:
      quest?.entries.flatMap(({ entrant, status }) =>
        entrant.name == null
          ? []
          : [
              {
                kind: entrant.kind,
                name: entrant.name,
                label: entrantLabel(entrant),
                started: status !== QUEST_NOT_STARTED,
              },
            ]
      ) ?? [],
    stops: stopsOf(quest).map((stop) => ({
      puzzleName: stop.puzzleName,
      displayName: stop.displayName,
      activationCode: stop.activationCode,
      cardWord: stop.cardWord ?? "",
      activatesItself: stop.activatesItself,
    })),
  };
}

/** One of a quest's stops, as the quest defines it. */
export type QuestStop = Schemas["QuestStop"];

/**
 * The quest's stops, in order, as the quest defines them: the same for every
 * entry, and for a template, which has none.
 * @param quest the quest as stored, if it exists
 * @returns its stops
 */
export function stopsOf(quest: Quest | undefined): QuestStop[] {
  return quest?.stops ?? [];
}

/**
 * How many stops at the start can't change: those any entry has reached,
 * since each reaches them in order. A completed entry stops the quest
 * changing at all until it's reset; that's checked separately.
 * @param quest the quest as stored, if it exists
 * @returns the number of fixed stops
 */
export function reachedCount(quest: Quest | undefined): number {
  return Math.max(
    0,
    ...(quest?.entries ?? []).map((entry) =>
      entry.status === QUEST_NOT_STARTED
        ? 0
        : entry.puzzles.filter((puzzle) => puzzle.status !== STEP_NOT_REACHED)
            .length
    )
  );
}

/**
 * Whether the quest's puzzles are locked: once any entry has completed it,
 * they can't change until that entry is reset.
 * @param quest the quest as stored, if it exists
 * @returns true if so
 */
export function isCompleted(quest: Quest | undefined): boolean {
  return (quest?.entries ?? []).some(
    (entry) => entry.status === QUEST_COMPLETED
  );
}

/**
 * Says which form field a problem the API reported is about.
 * @param field the request body's field, such as questName or
 *  puzzles.0.puzzleName
 * @returns the form's field
 */
export function formFieldOf(field: string): keyof QuestFormValues {
  if (field === "visibility") {
    return "isPrivate";
  }
  if (field.startsWith("entrants")) {
    return "entrants";
  }
  if (field.startsWith("puzzles")) {
    return "stops";
  }
  return field as keyof QuestFormValues;
}

/**
 * Saves a quest. Activation codes aren't sent, so each stop keeps its own and a
 * new one gets one. Card words are always sent: an empty one removes it. So is
 * whether each stop activates itself.
 * @param values what the editor holds
 * @param existing the quest as stored, when editing one
 * @returns the quest's name
 */
export async function saveQuest(
  values: QuestFormValues,
  existing: Quest | undefined
): Promise<string> {
  // A template has no players; its own settings count only for a template.
  const entrants = values.isTemplate
    ? []
    : values.entrants.map(({ kind, name }) => ({ kind, name }));
  const template = {
    template: values.isTemplate,
    // Only a template's copies can start as they're made.
    startedBy:
      values.startedBy === "copy" && !values.isTemplate
        ? ("staff" as const)
        : values.startedBy,
    forNewPlayers: values.isTemplate && values.forNewPlayers,
  };
  const puzzles = values.stops.map(
    ({ puzzleName, cardWord, activatesItself }) => ({
      puzzleName,
      cardWord: cardWord.trim(),
      activatesItself,
    })
  );
  const visibility = values.isPrivate ? "private" : "public";
  if (existing) {
    dataOrThrow(
      await api.PATCH("/quests/{questName}", {
        params: { path: { questName: existing.questName } },
        body: {
          displayName: values.displayName,
          visibility,
          ...template,
          entrants,
          puzzles,
        },
      })
    );
    return existing.questName;
  }
  const name = values.questName.trim();
  dataOrThrow(
    await api.POST("/quests", {
      body: {
        questName: name,
        displayName: values.displayName,
        visibility,
        ...template,
        entrants,
        puzzles,
      },
    })
  );
  return name;
}

/** What copying a quest asks: the copy's names and who plays it. */
export interface CopyFormValues {
  questName: string;
  displayName: string;
  /** The teams and players playing the copy, in order; at least one. */
  entrants: EntrantValues[];
  /**
   * Whether the copy's stops keep the original's activation codes, so the
   * same printed QR cards serve both.
   */
  keepActivationCodes: boolean;
}

/**
 * Copies a quest, for other teams or players.
 * @param original the quest's name
 * @param values what the copy form holds
 * @returns the copy's name
 */
export async function copyQuest(
  original: string,
  values: CopyFormValues
): Promise<string> {
  const name = values.questName.trim();
  dataOrThrow(
    await api.POST("/quests/{questName}/copies", {
      params: { path: { questName: original } },
      body: {
        questName: name,
        displayName: values.displayName,
        entrants: values.entrants.map(({ kind, name }) => ({ kind, name })),
        keepActivationCodes: values.keepActivationCodes,
      },
    })
  );
  return name;
}

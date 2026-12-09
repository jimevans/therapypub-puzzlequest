// What staff see: every quest, and each one's stops in order with their live
// status, for the people running things at the stops. Administrators see it
// too. It leaves out how to solve anything: see staffQuestSchema.
import { z } from "zod";
import * as QuestService from "../../services/quest.service.js";
import { pageQuery, pageSchema } from "../paging.js";
import { Problems, sendProblem, sendServiceProblem } from "../problems.js";
import {
  staffQuestSchema,
  staffQuestSummarySchema,
  toStaffQuestResource,
  toStaffQuestSummaryResource,
} from "./resources.js";
import { defineRoute } from "./route.js";

const questParams = z.object({
  questName: z.string().meta({ description: "The quest's name." }),
});

export const staffRoutes = [
  defineRoute({
    method: "get",
    path: "/staff/quests",
    operationId: "listStaffQuests",
    summary: "List quests for staff",
    description:
      "Every quest, with who plays it and how each entry is going, for staff to choose one to follow.",
    tags: ["Staff"],
    access: "staff",
    request: { query: pageQuery },
    responses: {
      200: {
        description: "A page of quests.",
        body: pageSchema(staffQuestSummarySchema),
      },
    },
    async handle(req, res) {
      // Templates aren't played, so there's nothing for staff to follow.
      const page = await QuestService.listQuestsPage(req.query, {
        templates: false,
      });
      res.json({
        items: page.items.map(toStaffQuestSummaryResource),
        next: page.next,
      });
    },
  }),
  defineRoute({
    method: "get",
    path: "/quests/{questName}/staff-view",
    operationId: "getStaffQuest",
    summary: "Follow a quest as staff",
    description:
      "The quest's stops, in order, with their activation codes, and every entry's progress on each stop, whether or not its players have reached it: live status and times. No solutions or hint text. A template, which no one plays, is not found.",
    tags: ["Staff"],
    access: "staff",
    request: { params: questParams },
    responses: {
      200: { description: "The quest.", body: staffQuestSchema },
    },
    problems: [Problems.notFound],
    async handle(req, res) {
      const found = await QuestService.getQuestWithEntries(
        req.params.questName
      );
      if (found.status === "error") {
        sendServiceProblem(res, found);
        return;
      }
      // Templates aren't played, so there's nothing for staff to follow.
      if (found.data.definition.template) {
        sendProblem(
          res,
          Problems.notFound,
          `No quest with quest name ${req.params.questName} found`
        );
        return;
      }
      res.json(toStaffQuestResource(found.data));
    },
  }),
];

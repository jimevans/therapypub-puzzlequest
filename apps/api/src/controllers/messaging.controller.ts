import type { Response } from "express";
import type {
  IncomingCallBody,
  IncomingTextBody,
} from "../schemas/messaging.schemas.js";
import * as MessagingService from "../services/messaging.service.js";

export async function receiveVoiceCall(
  req: { body: IncomingCallBody },
  res: Response
): Promise<void> {
  // Any quests the call starts have started by now.
  const reply = await MessagingService.respondToVoiceCall(req.body.From);
  res.type("text/xml").send(reply);
}

export async function receiveTextMessage(
  req: { body: IncomingTextBody },
  res: Response
): Promise<void> {
  const reply = await MessagingService.respondToTextMessage(
    req.body.From,
    req.body.Body,
    req.body.OptOutType
  );
  res.type("text/xml").send(reply);
}

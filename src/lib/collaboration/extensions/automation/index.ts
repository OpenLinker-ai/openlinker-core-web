import type { CommandRule } from "@/lib/collaboration/client";
import { flowCommands } from "./flows";
import { planCommands } from "./plans";
import { rosterCommands } from "./rosters";
import { sessionCommands } from "./sessions";

export const automationCommands: Record<string, CommandRule> = {
  ...sessionCommands,
  ...flowCommands,
  ...planCommands,
  ...rosterCommands,
};

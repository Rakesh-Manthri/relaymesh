import { getTableColumns, sql } from "drizzle-orm";
import { workspaces } from "./schema";

// Preview environments may still have the pre-project schema. A missing
// JSON key yields NULL, while selecting an absent column fails the whole login.
export const projectInstructions = sql<string>`coalesce(to_jsonb(${workspaces})->>'instructions', '')`;
export const projectFields = { ...getTableColumns(workspaces), instructions: projectInstructions };

import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { discoverTriageIssues } from "./triage-discovery";
import { recordTriageDecision } from "./triage-decisions";
import type { TriageStore } from "./triage-store";
import type { JiraSettings } from "../shared/settings";

export function createTriageAgentTools(store: TriageStore, readSettings: () => Promise<JiraSettings>) {
  return [
    defineAgentTool({
      name: "jira_list_triage_issues",
      title: "List Jira triage issues",
      description: "List new, QA-failed, or reassigned Jira tickets using the plugin's SQLite triage ledger.",
      input: z.object({ allReasons: z.boolean().default(false), all: z.boolean().default(false) }),
      async execute(input) {
        const settings = await readSettings();
        const result = await discoverTriageIssues({
          store,
          repo: settings.triageRepo,
          extraRepos: settings.triageExtraRepos.split(":").map((repo) => repo.trim()).filter(Boolean),
          allReasons: input.allReasons,
          all: input.all,
        });
        return { structuredContent: result };
      },
    }),
    defineAgentTool({
      name: "jira_record_triage_decision",
      title: "Record Jira triage decision",
      description: "Record a FIX, SKIP, NEEDS-INFO, or DONE decision in the plugin's SQLite triage ledger.",
      input: z.object({
        key: z.string().min(1),
        decision: z.enum(["FIX", "SKIP", "NEEDS-INFO", "DONE"]),
        branch: z.string().default(""),
        worktree: z.string().default(""),
        note: z.string().default(""),
      }),
      async execute(input) {
        return { structuredContent: await recordTriageDecision(store, input) };
      },
    }),
  ];
}

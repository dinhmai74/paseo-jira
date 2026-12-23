import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const listTriageIssuesRpc = defineRpc({
  name: "jira.list-triage-issues",
  input: z.object({ allReasons: z.boolean().default(false), all: z.boolean().default(false) }),
  output: z.object({
    repo: z.string(),
    windowDays: z.number(),
    generatedAt: z.string(),
    truncated: z.boolean(),
    count: z.number(),
    issues: z.array(z.object({
      key: z.string(),
      summary: z.string(),
      reasons: z.array(z.string()),
      event: z.string(),
      type: z.string(),
      status: z.string(),
      statusCategory: z.string(),
      priority: z.string().nullable(),
      project: z.string(),
      created: z.string(),
      updated: z.string(),
      ageDays: z.number(),
      staleHint: z.boolean(),
      labels: z.array(z.string()),
      components: z.array(z.string()),
      existingBranches: z.array(z.string()),
      existingWorktrees: z.array(z.object({ path: z.string(), branch: z.string() })),
      newComments: z.array(z.object({ author: z.string(), created: z.string(), mentionsMe: z.boolean() })),
      alreadyTriaged: z.unknown(),
      url: z.string().optional(),
    })),
  }),
});

export const recordTriageDecisionRpc = defineRpc({
  name: "jira.record-triage-decision",
  input: z.object({
    key: z.string().min(1),
    decision: z.enum(["FIX", "SKIP", "NEEDS-INFO", "DONE"]),
    branch: z.string().default(""),
    worktree: z.string().default(""),
    note: z.string().default(""),
  }),
  output: z.object({ recorded: z.boolean(), status: z.string().nullable() }),
});

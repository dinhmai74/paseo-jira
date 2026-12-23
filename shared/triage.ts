import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const triageAttemptSchema = z.object({
  label: z.enum(["primary", "fallback"]),
  keys: z.array(z.string()),
  startedAt: z.number(),
  before: z.array(z.string()).nullable().optional(),
  runId: z.string().nullable().optional(),
  triggerStatus: z.string().nullable().optional(),
  triggerMessage: z.string().optional(),
});

export const triageRunSchema = z.object({
  id: z.string(),
  startedAt: z.string(),
  finishedAt: z.string(),
  outcome: z.enum(["succeeded", "failed"]),
  result: z.string(),
});

export const triageStatusSchema = z.object({
  running: z.boolean(),
  intervalSeconds: z.number().int().positive(),
  lastCheckAt: z.string().nullable(),
  nextCheckAt: z.string().nullable(),
  lastResult: z.string(),
  attempt: triageAttemptSchema.nullable(),
  recentRuns: z.array(triageRunSchema),
});

export const triageStatusRpc = defineRpc({
  name: "jira.triage-status",
  input: z.object({}),
  output: triageStatusSchema,
});

export const runTriageNowRpc = defineRpc({
  name: "jira.run-triage-now",
  input: z.object({}),
  output: triageStatusSchema,
});

export const syncTriageSchedulesRpc = defineRpc({
  name: "jira.sync-triage-schedules",
  input: z.object({}),
  output: z.object({ synced: z.boolean() }),
});

export type TriageAttempt = z.output<typeof triageAttemptSchema>;
export type TriageStatus = z.output<typeof triageStatusSchema>;
export type TriageRun = z.output<typeof triageRunSchema>;

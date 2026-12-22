import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const createSprintOptionSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  state: z.string(),
  boardId: z.number().int(),
  boardName: z.string(),
  label: z.string(),
});

export type CreateSprintOption = z.output<typeof createSprintOptionSchema>;

export const selectedSprintSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  state: z.string(),
});

export type SelectedSprint = z.output<typeof selectedSprintSchema>;

export const listCreateSprintsRpc = defineRpc({
  name: "jira.list-create-sprints",
  input: z.object({}),
  output: z.object({
    projectKey: z.string(),
    sprints: z.array(createSprintOptionSchema),
    warnings: z.array(z.string()),
  }),
});

export const createTargetSchema = z.object({
  siteUrl: z.string(),
  projectKey: z.string(),
  issueType: z.string(),
});

export type CreateTarget = z.output<typeof createTargetSchema>;

export const preparedIssueSchema = z.object({
  line: z.number().int(),
  summary: z.string(),
  storyPoints: z.number().nullable(),
  imagePaths: z.array(z.string()),
});

export type PreparedIssue = z.output<typeof preparedIssueSchema>;

export const createIssueResultSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("created"),
    line: z.number().int(),
    summary: z.string(),
    storyPoints: z.number().nullable(),
    key: z.string(),
    url: z.string(),
    notes: z.array(z.string()),
  }),
  z.object({
    outcome: z.literal("failed"),
    line: z.number().int(),
    summary: z.string(),
    storyPoints: z.number().nullable(),
    error: z.string(),
  }),
  z.object({
    outcome: z.literal("unknown"),
    line: z.number().int(),
    summary: z.string(),
    storyPoints: z.number().nullable(),
    error: z.string(),
  }),
]);

export type CreateIssueResult = z.output<typeof createIssueResultSchema>;

export const sprintAssignmentSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("skipped"),
    reason: z.enum(["none", "no-created-issues"]),
    addedKeys: z.array(z.string()),
    failedKeys: z.array(z.string()),
    error: z.null(),
  }),
  z.object({
    status: z.literal("finished"),
    addedKeys: z.array(z.string()),
    failedKeys: z.array(z.string()),
    error: z.string().nullable(),
  }),
]);

export type SprintAssignment = z.output<typeof sprintAssignmentSchema>;

export const linkJobSchema = z.object({
  status: z.enum(["running", "done"]),
  targetKey: z.string(),
  linkTypeId: z.string(),
  label: z.string(),
  total: z.number().int(),
  linkedKeys: z.array(z.string()),
  skippedKeys: z.array(z.string()),
  failures: z.array(
    z.object({
      key: z.string(),
      error: z.string(),
    }),
  ),
});

export type LinkJob = z.output<typeof linkJobSchema>;

export const createJobPhaseSchema = z.enum([
  "authenticating",
  "creating",
  "adding-to-sprint",
  "done",
  "failed",
]);

export type CreateJobPhase = z.output<typeof createJobPhaseSchema>;

export const createJobSchema = z.object({
  submissionId: z.string(),
  phase: createJobPhaseSchema,
  target: createTargetSchema,
  sprint: selectedSprintSchema.nullable(),
  total: z.number().int(),
  currentIndex: z.number().int(),
  error: z.string().nullable(),
  results: z.array(createIssueResultSchema),
  sprintAssignment: sprintAssignmentSchema.nullable(),
  navigatorUrl: z.string().nullable(),
  link: linkJobSchema.nullable(),
});

export type CreateJob = z.output<typeof createJobSchema>;

export const prepareCreateRpc = defineRpc({
  name: "jira.prepare-create",
  input: z.object({
    draft: z.string(),
  }),
  output: z.object({
    target: createTargetSchema,
    issues: z.array(preparedIssueSchema),
  }),
});

export const startCreateIssuesRpc = defineRpc({
  name: "jira.start-create-issues",
  input: z.object({
    submissionId: z.string().min(1),
    draft: z.string(),
    sprint: selectedSprintSchema.nullable(),
    target: createTargetSchema,
  }),
  output: z.object({}),
});

export const getCreateJobRpc = defineRpc({
  name: "jira.get-create-job",
  input: z.object({}),
  output: z.object({
    job: createJobSchema.nullable(),
  }),
});

export const linkTypeSchema = z.object({
  id: z.string(),
  name: z.string(),
  outward: z.string(),
});

export type LinkType = z.output<typeof linkTypeSchema>;

export const listLinkTypesRpc = defineRpc({
  name: "jira.list-link-types",
  input: z.object({}),
  output: z.object({
    linkTypes: z.array(linkTypeSchema),
  }),
});

export const startLinkCreatedRpc = defineRpc({
  name: "jira.start-link-created",
  input: z.object({
    submissionId: z.string().min(1),
    targetKey: z.string().min(1),
    linkTypeId: z.string().min(1),
  }),
  output: z.object({}),
});

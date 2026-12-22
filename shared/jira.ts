import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const statusCategorySchema = z.enum(["new", "indeterminate", "done"]);

export type StatusCategory = z.output<typeof statusCategorySchema>;

export const jiraIssueSchema = z.object({
  key: z.string(),
  summary: z.string(),
  issueType: z.string(),
  status: z.string(),
  statusCategory: statusCategorySchema,
  priority: z.string().nullable(),
  assigneeName: z.string().nullable(),
  assigneeAvatarUrl: z.string().nullable(),
  context: z.string(),
  url: z.string(),
  updatedAt: z.string(),
  storyPoints: z.number().nullable(),
});

export type JiraIssue = z.output<typeof jiraIssueSchema>;

export const issueScopeSchema = z.enum(["sprint", "mine", "all"]);

export type IssueScope = z.output<typeof issueScopeSchema>;

export const searchIssuesRpc = defineRpc({
  name: "jira.search-issues",
  input: z.object({ scope: issueScopeSchema, query: z.string() }),
  output: z.object({ issues: z.array(jiraIssueSchema) }),
});

export const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9]+-\d+$/i;

/**
 * A key surrounded by anything but letters and digits, so `feat/CORE-123_slug` and `CORE-123` both match.
 * `\b` is wrong here because the underscore in a slug is itself a word character.
 */
const EMBEDDED_ISSUE_KEY_PATTERN = /(?:^|[^A-Za-z0-9])([A-Z][A-Z0-9]+-\d+)(?![A-Za-z0-9])/;

const LEADING_ISSUE_KEY_PATTERN = /^[a-z][a-z0-9]+-\d+(?=[-_]|$)/i;

/** Finds an uppercase ticket key such as `ABC-123` inside a branch name or workspace title. */
export function findIssueKey(text: string): string | null {
  return text.match(EMBEDDED_ISSUE_KEY_PATTERN)?.[1] ?? null;
}

/** Reads a key of any case that starts the branch's last segment: `fix/abc-123-login` gives `ABC-123`. */
export function findLeadingBranchIssueKey(branchName: string): string | null {
  const lastSegment = branchName.split("/").pop() ?? "";
  return lastSegment.match(LEADING_ISSUE_KEY_PATTERN)?.[0].toUpperCase() ?? null;
}

export function findWorkspaceIssueKey({ branch, title }: { branch: string | null; title: string | null }): string | null {
  return findIssueKey(branch ?? "") ?? findIssueKey(title ?? "") ?? findLeadingBranchIssueKey(branch ?? "");
}

const issueKeySchema = z.string().regex(ISSUE_KEY_PATTERN);

export const jiraTransitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  toStatus: z.string(),
  toStatusCategory: statusCategorySchema,
});

export type JiraTransition = z.output<typeof jiraTransitionSchema>;

export const getIssueStatusRpc = defineRpc({
  name: "jira.get-issue-status",
  input: z.object({ key: issueKeySchema }),
  output: z.object({
    url: z.string(),
    status: z.string(),
    statusCategory: statusCategorySchema,
    transitions: z.array(jiraTransitionSchema),
  }),
});

export const transitionIssueRpc = defineRpc({
  name: "jira.transition-issue",
  input: z.object({ key: issueKeySchema, transitionId: z.string().min(1) }),
  output: z.object({}),
});

export const estimateGapRankSchema = z.enum(["Blocker", "High", "Medium", "Low"]);

export type EstimateGapRank = z.output<typeof estimateGapRankSchema>;

export const ticketEstimateSchema = z.object({
  flow: z.string(),
  files: z.array(z.string()),
  seams: z.array(z.string()),
  outOfRepo: z.array(z.string()),
  gaps: z.array(z.object({ rank: estimateGapRankSchema, question: z.string() })),
  sizeRange: z.object({ minLines: z.number(), maxLines: z.number() }),
});

export type TicketEstimate = z.output<typeof ticketEstimateSchema>;

export const estimateEntrySchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("running") }),
  z.object({ status: z.literal("done"), estimate: ticketEstimateSchema }),
  z.object({ status: z.literal("failed"), error: z.string() }),
]);

export type EstimateEntry = z.output<typeof estimateEntrySchema>;

export const startEstimateRpc = defineRpc({
  name: "jira.start-estimate",
  input: z.object({ key: issueKeySchema, cwd: z.string().min(1) }),
  output: z.object({}),
});

export const listEstimatesRpc = defineRpc({
  name: "jira.list-estimates",
  input: z.object({}),
  output: z.object({ estimatesByKey: z.record(z.string(), estimateEntrySchema) }),
});

export const testConnectionRpc = defineRpc({
  name: "jira.test-connection",
  input: z.object({}),
  output: z.object({ displayName: z.string() }),
});

export const jiraCommentSchema = z.object({
  id: z.string(),
  authorName: z.string(),
  createdAt: z.string(),
  body: z.string(),
});

export type JiraComment = z.output<typeof jiraCommentSchema>;

export const jiraAttachmentSchema = z.object({
  id: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  /** Jira's content path; empty when the attachment has no downloadable content. */
  contentPath: z.string(),
});

export type JiraAttachment = z.output<typeof jiraAttachmentSchema>;

export const jiraIssueDetailSchema = z.object({
  key: z.string(),
  /** Jira wiki markup, rendered by `shared/wiki-text.ts`. */
  description: z.string(),
  reporterName: z.string().nullable(),
  comments: z.array(jiraCommentSchema),
  attachments: z.array(jiraAttachmentSchema),
});

export type JiraIssueDetail = z.output<typeof jiraIssueDetailSchema>;

export const getIssueDetailRpc = defineRpc({
  name: "jira.get-issue-detail",
  input: z.object({ key: issueKeySchema }),
  output: jiraIssueDetailSchema,
});

export const getIssueRpc = defineRpc({
  name: "jira.get-issue",
  input: z.object({ key: issueKeySchema }),
  output: jiraIssueSchema,
});

/**
 * Children of one issue.
 *
 * Jira's hierarchy here is Epic/Story/Task with Sub-tasks underneath, so `parent = "KEY"` is the
 * relation that actually holds work breakdown on a real site. `onlyMine` narrows to the caller.
 */
export const listChildIssuesRpc = defineRpc({
  name: "jira.list-child-issues",
  input: z.object({ key: issueKeySchema, onlyMine: z.boolean() }),
  output: z.object({ issues: z.array(jiraIssueSchema) }),
});

export const resolveStoryTasksRpc = defineRpc({
  name: "jira.resolve-story-tasks",
  input: z.object({ key: issueKeySchema, onlyMine: z.boolean() }),
  output: z.object({ storyKeys: z.array(z.string()), issues: z.array(jiraIssueSchema) }),
});

/**
 * Attachment bytes for one image.
 *
 * Jira serves attachment content only to an authenticated request, so the daemon reads the image and
 * the client shows the returned bytes. The API token never reaches the client.
 */
export const getAttachmentImageRpc = defineRpc({
  name: "jira.get-attachment-image",
  input: z.object({ contentPath: z.string().min(1) }),
  output: z.object({ base64: z.string(), mimeType: z.string() }),
});
